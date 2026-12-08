// Name → icon id resolution for the Explorer tree, using the tables generated
// from material-icon-theme by `npm run icons:files`. Kept free of Vite-only
// APIs (`import.meta.glob`) so the node test runner can exercise it directly.
import iconMap from './fileIcons.generated.json';

type Table = Record<string, string>;

interface IconMap {
  file: string;
  folder: string;
  folderExpanded: string;
  fileNames: Table;
  fileExtensions: Table;
  folderNames: Table;
  folderNamesExpanded: Table;
  light: {
    fileNames: Table;
    fileExtensions: Table;
    folderNames: Table;
    folderNamesExpanded: Table;
  };
}

const map = iconMap as IconMap;

export interface IconIds {
  /** Icon id for the dark theme (the theme's default). */
  dark: string;
  /** Icon id for the light theme; equals `dark` when no light twin exists. */
  light: string;
}

/**
 * Same order as the theme: exact file name, then the longest compound
 * extension (`schema.json` before `json`, `d.ts` before `ts`). Matching is
 * case-insensitive, as VS Code does on Windows.
 */
function lookupFile(lower: string, names: Table, exts: Table): string | undefined {
  const named = names[lower];
  if (named) return named;
  for (let i = lower.indexOf('.'); i !== -1; i = lower.indexOf('.', i + 1)) {
    const ext = lower.slice(i + 1);
    if (ext !== '' && exts[ext]) return exts[ext];
  }
  return undefined;
}

export function fileIconIds(name: string): IconIds {
  const lower = name.toLowerCase();
  const dark = lookupFile(lower, map.fileNames, map.fileExtensions) ?? map.file;
  const light = lookupFile(lower, map.light.fileNames, map.light.fileExtensions) ?? dark;
  return { dark, light };
}

export function folderIconIds(name: string, expanded: boolean): IconIds {
  const lower = name.toLowerCase();
  const names = expanded ? map.folderNamesExpanded : map.folderNames;
  const lightNames = expanded ? map.light.folderNamesExpanded : map.light.folderNames;
  const dark = names[lower] ?? (expanded ? map.folderExpanded : map.folder);
  return { dark, light: lightNames[lower] ?? dark };
}
