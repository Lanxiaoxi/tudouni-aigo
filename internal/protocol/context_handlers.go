package protocol

// The context browser (protocol 26): the request row by row, and one row's body.
//
// Both answers are `ui` messages, and both carry a refusal as `problem` beside
// the envelope rather than as a notice. The browser is a panel drawn over the
// transcript, so a notice would land behind the thing that asked — the trap the
// files and memory panels hit first.

// ContextBrowser is the optional runtime half. A runtime without it answers with
// `problem`, which beats an empty list: "this request has no rows" and "this
// build cannot list them" look identical on screen.
type ContextBrowser interface {
	ContextInspect() map[string]any
	ContextItemRead(rowID string) (map[string]any, error)
}

func (s *Server) handleContextBrowser(kind string, message map[string]any) {
	answerKind := UIContextItems
	if kind == InContextItemRead {
		answerKind = UIContextItem
	}
	envelope := map[string]any{"v": VERSION, "t": OutUI, "kind": answerKind}
	refuse := func(problem string) {
		envelope["problem"] = problem
		if rowID, ok := String(message, "row_id"); ok {
			envelope["row_id"] = rowID
		}
		s.Send(envelope)
	}

	runtime := s.current()
	if runtime == nil {
		refuse("no session yet")
		return
	}
	browser, ok := runtime.(ContextBrowser)
	if !ok {
		refuse("this runtime cannot list the request")
		return
	}

	if kind == InContextInspect {
		for key, value := range browser.ContextInspect() {
			envelope[key] = value
		}
		s.Send(envelope)
		return
	}

	rowID, ok := String(message, "row_id")
	if !ok || rowID == "" {
		refuse("context_item_read needs a row_id")
		return
	}
	payload, err := browser.ContextItemRead(rowID)
	if err != nil {
		refuse(err.Error())
		return
	}
	for key, value := range payload {
		envelope[key] = value
	}
	s.Send(envelope)
}
