/**
 * highlight.js as the app configures it: rehype-highlight with lowlight's
 * `common` set, plus the grammars `languages.ts` names that `common` lacks,
 * plus every file extension in that table as an alias.
 *
 * Only ever loaded through `highlighter.ts`'s dynamic import, so none of it is
 * on the startup path. The imports are static and named on purpose: that is
 * what lets the bundler keep `common` and drop lowlight's `all` set, which a
 * namespace import of `lowlight` could drag in.
 */
import rehypeHighlight, { type Options } from 'rehype-highlight';
import { common } from 'lowlight';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import groovy from 'highlight.js/lib/languages/groovy';
import nginx from 'highlight.js/lib/languages/nginx';
import powershell from 'highlight.js/lib/languages/powershell';
import protobuf from 'highlight.js/lib/languages/protobuf';
import { hljsAliases } from './languages';

export const HIGHLIGHT_OPTIONS: Options = {
  languages: { ...common, dockerfile, groovy, nginx, powershell, protobuf },
  aliases: hljsAliases(),
};

export { rehypeHighlight };
