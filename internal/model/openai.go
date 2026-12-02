package model

import (
	"encoding/json"
	"fmt"
	"strings"
)

// upstreamError is the shape a gateway uses to report a failure **inside** a
// stream that it still answers 200: one data line that is an error object
// (`{"message": "…", "code": 503}`) or an OpenAI error envelope
// (`{"error": {…}}`), with no `choices` and no `usage`.
//
// It is a different failure from an HTTP error status: the transport saw a
// successful response, so nothing upstream of the stream parser will ever learn
// that the model never answered. A chat-completions data line that is not a
// completion chunk is either one of these two or nothing the stream needs
// (the usage-only trailer), so an error shape is the only reading of a chunk
// that says "it failed" in its own words.
//
// The code is classified as transient: a 503 upstream is a condition the
// endpoint may well stop having, and the retry loop is the existing answer to
// exactly that. A fatal classification would turn one flaky upstream into a
// dead turn after a single request.
func upstreamError(chunk map[string]any) error {
	nested, _ := chunk["error"].(map[string]any)
	if nested == nil && firstString(chunk, "message") == "" {
		// The bare shape only counts when it names a message: an OpenAI error
		// envelope is a failure in every state, but a `message` field on some
		// other kind of vendor chunk is not this program's to read as one.
		return nil
	}
	message := failureText(chunk)
	// The message shape of this shape's errors carries a numeric `code` beside
	// the text, and failureText only folds in string codes — the number is the
	// part that tells a 503 from a 400, so it is named.
	if nested == nil {
		if raw, present := chunk["code"]; present {
			message = message + " (code " + fmt.Sprint(raw) + ")"
		}
	}
	return AsTransient("the endpoint reported an error mid-stream: %s", message)
}

// openaiDialect speaks the chat completions shape: POST /chat/completions, a
// `choices` array, `reasoning_content` for thinking, `role: "tool"` for results.
//
// This is the shape the adapter was born with and it is still the default. The
// code here is what used to be spread through openai.go; it was moved, not
// rewritten, so a route with no `api_style` sends exactly the bytes it sent
// before.
type openaiDialect struct{}

func (openaiDialect) path() string { return "/chat/completions" }

// wantsStreamOptions is true: `stream_options.include_usage` is a parameter of
// this family, and dropping it after a rejection is the recovery that exists for
// it.
func (openaiDialect) wantsStreamOptions() bool { return true }

// credentialHeader is the Authorization header: this family authenticates with a
// bearer token.
func (openaiDialect) credentialHeader() string { return credentialHeaderBearer }

// probeCarriesLevel is true: `reasoning_effort` goes out verbatim, so a probe's
// answer is an answer about that level.
func (openaiDialect) probeCarriesLevel() bool { return true }

// onTheWireMessage keeps only the fields the chat completions shape defines, for
// the messages whose fields are all strings or arrays of objects and therefore
// need no rebuilding.
//
// The four roles this program sends are:
//
//	system     {role, content}
//	user       {role, content}
//	assistant  {role, content, tool_calls}   (+ reasoning_content, see below)
//	tool       {role, content, tool_call_id, name}
//
// `name` is kept because it is the documented optional field of these roles, even
// though nothing here sets it — a gateway that reads it should not be sent a
// request that means something else. Everything else is dropped, and what that
// currently drops is `artifact_id`, a field of this program's session format.
//
// The whitelist is a property of OpenAI's shape rather than of this program, so it
// lives with the dialect: the day a second shape accepts the list whole it needs
// its own list, and the day this one gains a field the whitelist has to be told.
//
// `replayReasoning` is the exception that needed telling. It is a message field of
// the thinking mode rather than of the base shape, and it costs a round trip when
// it is wrong in either direction:
//
//   - Sending it to an endpoint that never asked is an unknown-field refusal on
//     some gateways, so it is not simply always sent.
//   - Withholding it from one that requires it answers 400 and kills the turn —
//     measured on opencode-go / deepseek-v4.1-flash.
//
// So it is passed in: the transport knows, per endpoint, which of the two answers
// this endpoint gave. See ReasoningKnobs.ReplayReasoning.
func (openaiDialect) onTheWireMessage(message map[string]any, replayReasoning bool) map[string]any {
	keys := []string{"role", "content", "tool_calls", "tool_call_id", "name"}
	if replayReasoning {
		keys = append(keys, "reasoning_content")
	}
	clean := make(map[string]any, len(keys))
	for _, key := range keys {
		if value, ok := message[key]; ok {
			clean[key] = value
		}
	}
	return clean
}

func (openaiDialect) encode(request dialectRequest) (map[string]any, error) {
	messages := make([]map[string]any, 0, len(request.messages))
	for _, message := range request.messages {
		clean := openaiDialect{}.onTheWireMessage(message, request.knobs.ReplayReasoning)
		// The whitelist above keeps `content` as it stands, which was correct while
		// a body was always text. It is not any more: a body carrying a picture holds
		// a part that names an artifact id, and passing that through would put this
		// program's own field on the wire — the same failure `artifact_id` produced,
		// with the same permanent consequence.
		if body, ok := message["content"].([]any); ok {
			clean["content"] = openaiContent(body, request.images)
		}
		messages = append(messages, clean)
	}
	body := map[string]any{
		"model":    request.model,
		"messages": messages,
	}
	if len(request.tools) > 0 {
		body["tools"] = request.tools
	}
	applyOpenAIRequestFields(body, request.knobs)
	if request.stream {
		body["stream"] = true
		if request.includeStreamUsage {
			body["stream_options"] = map[string]any{"include_usage": true}
		}
	}
	return body, nil
}

// openaiContent rewrites one body into this protocol's content-array form.
//
// The two block types are the documented ones for a user turn:
//
//	{"type": "text",      "text": "…"}
//	{"type": "image_url", "image_url": {"url": "data:image/png;base64,…"}}
//
// A picture whose bytes cannot be fetched becomes a **text block describing it**,
// never an image block with an empty url: two of the three endpoints refuse the
// empty form with a message about the request shape, and the third accepts it and
// shows the model nothing — which is worse, because the model then answers a
// question about a picture it never saw.
//
// Text blocks are emitted **verbatim**, including empty ones, because a body that
// was assembled elsewhere decides what belongs in it; only this program's own
// picture parts are translated.
func openaiContent(parts []any, loader ImageLoader) []any {
	out := make([]any, 0, len(parts))
	for _, entry := range parts {
		if image, isImage := readImagePart(entry); isImage {
			body, reason, ok := loadImage(image, loader)
			if !ok {
				out = append(out, map[string]any{"type": partText, "text": reason})
				continue
			}
			out = append(out, map[string]any{
				"type":      "image_url",
				"image_url": map[string]any{"url": dataURL(image.MIME, body)},
			})
			continue
		}
		out = append(out, entry)
	}
	return out
}

func (openaiDialect) parseUnary(raw []byte) (ModelResponse, error) {
	var payload map[string]any
	if err := json.Unmarshal(raw, &payload); err != nil {
		return ModelResponse{}, AsFatal("the response is not JSON: %v", err)
	}

	choices, _ := payload["choices"].([]any)
	if len(choices) == 0 {
		return ModelResponse{}, AsFatal("the response has no choices")
	}
	choice, _ := choices[0].(map[string]any)
	message, _ := choice["message"].(map[string]any)

	result := ModelResponse{
		Usage:        extractUsage(payload["usage"]),
		Reasoning:    extractReasoning(message),
		FinishReason: firstString(choice, "finish_reason"),
	}
	if content, ok := message["content"].(string); ok {
		result.Content = &content
	}
	result.ToolCalls = parseToolCallItems(message["tool_calls"], []string{"id"}, []string{"name"})
	return result, nil
}

func (openaiDialect) parseStream(body reader, sink DeltaSink, shouldStop func() bool) (ModelResponse, error) {
	return readSSE(body, sink, shouldStop, func(chunk map[string]any, accumulator *responseAccumulator) error {
		// Usage may arrive on its own chunk, including the one after the last
		// content chunk, so it is read before anything else looks at `choices`.
		if usage := extractUsage(chunk["usage"]); usage != nil {
			accumulator.usage = usage
		}

		choices, _ := chunk["choices"].([]any)
		if len(choices) == 0 {
			// The usage-only trailer is the one chunk without choices this program
			// expects. Anything else that says it failed in its own words must not
			// be read as "the model chose to stop": letting it through is how an
			// upstream 503 delivered inside the stream came to look like a normal,
			// empty answer.
			if err := upstreamError(chunk); err != nil {
				return err
			}
			return nil
		}
		choice, _ := choices[0].(map[string]any)
		// Read before the delta is examined: the chunk that carries the marker
		// often carries no content at all, and skipping it is how a generation
		// that ran out of room came to look exactly like one that chose to stop.
		if finish := firstString(choice, "finish_reason"); finish != "" {
			accumulator.finishReason = finish
		}
		delta, _ := choice["delta"].(map[string]any)
		if delta == nil {
			return nil
		}

		if text, ok := delta["content"].(string); ok && text != "" {
			accumulator.text(text)
			if sink != nil {
				sink(text, "")
			}
		}
		if reasoning := extractReasoning(delta); reasoning != nil && *reasoning != "" {
			accumulator.reasoningText(*reasoning)
			if sink != nil {
				sink("", *reasoning)
			}
		}
		accumulator.toolCalls(delta["tool_calls"])
		return nil
	})
}

// applyOpenAIRequestFields writes the reasoning switch into a chat completions body.
//
// **One field, not two.** This dialect used to send `thinking: {"type": "enabled"}` or
// `{"type": "disabled"}` beside `reasoning_effort`, because that is what the previous
// generation wrote: the OpenAI SDK treats `extra_body` as an escape hatch and merges
// it into the top level, so the field reached the wire without the SDK having a type
// for it. Writing the JSON by hand has no such requirement, and the second field
// turned out to be pure liability — measured against a real gateway it is redundant
// (`reasoning_effort` alone expresses on, off and the level), and an upstream that
// does not know the field rejects the whole request with `json: unknown field
// "thinking"`. A field nobody needs is not free: it is a rejection waiting for the one
// gateway that has never heard of it.
//
// `"none"` is how thinking is turned off, and it is a real value of this parameter
// rather than an invented one. It is not universally accepted — a thinking-only model
// refuses it by name — and that refusal is what `Complete` recovers from by sending
// the request again with nothing said about reasoning at all.
func applyOpenAIRequestFields(body map[string]any, knobs ReasoningKnobs) {
	if knobs.omit {
		// Nothing to say. A thinking-only model refuses an explicit "do not think"
		// instruction by name, and the only request it accepts is silent on the
		// subject — so silence is what this state means, and it is different from
		// "off".
		return
	}
	if knobs.Thinking {
		body["reasoning_effort"] = knobs.Effort
		return
	}
	body["reasoning_effort"] = offEffort
}

// offEffort is the value that means "do not reason".
//
// It is named rather than inlined because it is a protocol literal that appears in
// the request builder and in the refusal detection, and the two have to agree.
const offEffort = "none"

// extractReasoning reads the thinking text from a message or a streaming delta.
//
// A gateway without the field, or with it set to null or to something that is not
// a string, is not an error: the feature is optional, and saying nothing is the
// correct reading of "nothing there".
func extractReasoning(message map[string]any) *string {
	if message == nil {
		return nil
	}
	for _, key := range []string{"reasoning_content", "reasoning"} {
		if text, ok := message[key].(string); ok && text != "" {
			return &text
		}
	}
	return nil
}

// reasoningReplayRejection marks a 400 that is specifically about the thinking this
// request left out.
//
// It is a distinct type from thinkingInstructionRejection, which is about being
// asked *not* to think, because the two recoveries are opposite: one retries with
// the reasoning sent back and the other retries with nothing said about reasoning
// at all. Collapsing them would answer the wrong one.
type reasoningReplayRejection struct{ Msg string }

func (e *reasoningReplayRejection) Error() string { return e.Msg }

func isReasoningReplayRejection(err error) bool {
	_, ok := err.(*reasoningReplayRejection)
	return ok
}

// isReasoningReplayRefusal recognises the endpoint that will not accept a thinking
// turn whose reasoning was not sent back with it.
//
// The wording is the endpoint's and is matched narrowly, because the recovery is
// only correct for this one refusal: a request that leaves out reasoning the
// endpoint requires is answered with this sentence by name, while every other 400
// that merely mentions `reasoning_content` — a bad value, a field it does not
// accept — is a different problem that resending cannot fix.
func isReasoningReplayRefusal(lowerBody string) bool {
	return strings.Contains(lowerBody, "must be passed back") &&
		strings.Contains(lowerBody, "reasoning_content")
}

// extractUsage normalises an OpenAI-shaped usage block.
//
// The cache hit count comes from the standard `prompt_tokens_details.cached_tokens`
// rather than a provider-specific field: this dialect is called "OpenAI
// compatible", so a vendor extension must not be a required part of it.
func extractUsage(raw any) *TokenUsage {
	block, ok := raw.(map[string]any)
	if !ok {
		// No usage block means "unknown", not "zero". A gateway that does not send
		// one has not spent nothing.
		return nil
	}
	usage := &TokenUsage{
		PromptTokens:     intOf(block["prompt_tokens"]),
		CompletionTokens: intOf(block["completion_tokens"]),
	}
	if details, ok := block["prompt_tokens_details"].(map[string]any); ok {
		if raw, present := details["cached_tokens"]; present {
			usage.CachedTokens = intOf(raw)
			usage.CacheReported = true
		}
	}
	// DeepSeek's documented spelling, read only when the standard one is absent:
	// a gateway passing DeepSeek through unchanged reports its hits here.
	if raw, present := block["prompt_cache_hit_tokens"]; present && !usage.CacheReported {
		usage.CachedTokens = intOf(raw)
		usage.CacheReported = true
	}
	if usage.PromptTokens == 0 && usage.CompletionTokens == 0 && usage.CachedTokens == 0 {
		// A block whose counters are all zero is a gateway that sends the field
		// without measuring anything, or one that sends it on a frame where it
		// means nothing yet. That is "unknown", not "free" — the same reading the
		// other two dialects already make, and the one that keeps a real request
		// out of the audit as a zero-token call.
		return nil
	}
	return usage
}

func intOf(value any) int {
	switch number := value.(type) {
	case float64:
		return int(number)
	case int:
		return number
	case int64:
		return int(number)
	default:
		return 0
	}
}

// firstString returns the first key that holds a non-empty string.
func firstString(object map[string]any, keys ...string) string {
	for _, key := range keys {
		if text, ok := object[key].(string); ok && text != "" {
			return text
		}
	}
	return ""
}
