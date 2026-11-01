import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import clojure from 'highlight.js/lib/languages/clojure';
import cmake from 'highlight.js/lib/languages/cmake';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import dart from 'highlight.js/lib/languages/dart';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import dos from 'highlight.js/lib/languages/dos';
import elixir from 'highlight.js/lib/languages/elixir';
import elm from 'highlight.js/lib/languages/elm';
import erlang from 'highlight.js/lib/languages/erlang';
import fsharp from 'highlight.js/lib/languages/fsharp';
import go from 'highlight.js/lib/languages/go';
import graphql from 'highlight.js/lib/languages/graphql';
import groovy from 'highlight.js/lib/languages/groovy';
import haskell from 'highlight.js/lib/languages/haskell';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import julia from 'highlight.js/lib/languages/julia';
import kotlin from 'highlight.js/lib/languages/kotlin';
import latex from 'highlight.js/lib/languages/latex';
import less from 'highlight.js/lib/languages/less';
import lua from 'highlight.js/lib/languages/lua';
import makefile from 'highlight.js/lib/languages/makefile';
import markdown from 'highlight.js/lib/languages/markdown';
import nim from 'highlight.js/lib/languages/nim';
import objectivec from 'highlight.js/lib/languages/objectivec';
import perl from 'highlight.js/lib/languages/perl';
import php from 'highlight.js/lib/languages/php';
import powershell from 'highlight.js/lib/languages/powershell';
import protobuf from 'highlight.js/lib/languages/protobuf';
import python from 'highlight.js/lib/languages/python';
import r from 'highlight.js/lib/languages/r';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import scala from 'highlight.js/lib/languages/scala';
import scss from 'highlight.js/lib/languages/scss';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import vbnet from 'highlight.js/lib/languages/vbnet';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const LANGUAGES = {
  bash, c, clojure, cmake, cpp, csharp, css, dart, diff, dockerfile, dos, elixir, elm, erlang, fsharp, go, graphql,
  groovy, haskell, ini, java, javascript, json, julia, kotlin, latex, less, lua, makefile, markdown, nim, objectivec,
  perl, php, powershell, protobuf, python, r, ruby, rust, scala, scss, sql, swift, typescript, vbnet, xml, yaml,
};
for (const [name, language] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, language);

type BundledLanguage = keyof typeof LANGUAGES;
export type HighlightLanguage = BundledLanguage | 'plaintext';
const BUNDLED = Object.keys(LANGUAGES) as BundledLanguage[];

/** Bigger files are shown without colours: highlighting them would stall the JS thread. */
export const HIGHLIGHT_MAX_CHARS = 200_000;
export const HIGHLIGHT_MAX_LINES = 5_000;

// The desktop's `codeLanguage` (WorkspaceFilePreview.tsx), mapped from its
// Shiki names onto the highlight.js grammars bundled here.
const FILENAMES: Record<string, HighlightLanguage> = {
  dockerfile: 'dockerfile',
  containerfile: 'dockerfile',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  'cmakelists.txt': 'cmake',
  gemfile: 'ruby',
  rakefile: 'ruby',
  podfile: 'ruby',
  brewfile: 'ruby',
  vagrantfile: 'ruby',
  jenkinsfile: 'groovy',
  '.editorconfig': 'ini',
  '.gitignore': 'bash',
  '.dockerignore': 'bash',
  '.npmignore': 'bash',
  '.env': 'bash',
  '.bashrc': 'bash',
  '.zshrc': 'bash',
};

const EXTENSIONS: Record<string, HighlightLanguage> = {
  bash: 'bash', sh: 'bash', zsh: 'bash', env: 'bash',
  bat: 'dos', cmd: 'dos',
  c: 'c', h: 'c',
  cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp',
  cs: 'csharp',
  clj: 'clojure', cljs: 'clojure', edn: 'clojure',
  cmake: 'cmake',
  css: 'css', scss: 'scss', sass: 'scss', less: 'less',
  dart: 'dart',
  diff: 'diff', patch: 'diff',
  dockerfile: 'dockerfile',
  elm: 'elm',
  erl: 'erlang', hrl: 'erlang',
  ex: 'elixir', exs: 'elixir',
  fs: 'fsharp', fsx: 'fsharp',
  go: 'go',
  gradle: 'groovy', groovy: 'groovy',
  graphql: 'graphql', gql: 'graphql',
  hs: 'haskell',
  htm: 'xml', html: 'xml', xml: 'xml', plist: 'xml', svg: 'xml', vue: 'xml', svelte: 'xml', astro: 'xml',
  cfg: 'ini', conf: 'ini', editorconfig: 'ini', ini: 'ini', toml: 'ini',
  java: 'java',
  js: 'javascript', cjs: 'javascript', mjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', cts: 'typescript', mts: 'typescript', tsx: 'typescript',
  json: 'json', json5: 'json', jsonc: 'json', ipynb: 'json', lock: 'json',
  jl: 'julia',
  kt: 'kotlin', kts: 'kotlin',
  tex: 'latex',
  lua: 'lua',
  m: 'objectivec', mm: 'objectivec',
  makefile: 'makefile', mk: 'makefile',
  md: 'markdown', markdown: 'markdown', mdx: 'markdown', mdown: 'markdown', mkd: 'markdown',
  nim: 'nim',
  php: 'php',
  pl: 'perl', pm: 'perl',
  proto: 'protobuf',
  ps1: 'powershell', psm1: 'powershell',
  py: 'python', pyi: 'python',
  r: 'r',
  rb: 'ruby',
  rs: 'rust',
  scala: 'scala', sc: 'scala',
  sql: 'sql',
  swift: 'swift',
  vb: 'vbnet',
  yaml: 'yaml', yml: 'yaml',
};

function baseName(path: string): string {
  return (path.split(/[\\/]/).pop() ?? '').toLowerCase();
}

function extension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1) : '';
}

/** The highlighting language for a file, from its name (`Dockerfile`, `.env.local`) or extension. */
export function codeLanguage(path: string): HighlightLanguage {
  const name = baseName(path);
  if (FILENAMES[name]) return FILENAMES[name];
  if (name.startsWith('dockerfile')) return 'dockerfile';
  if (name.startsWith('.env.')) return 'bash';
  return EXTENSIONS[extension(name)] ?? 'plaintext';
}

/** The desktop renders these as Markdown (`isMarkdownFile`). */
export function isMarkdownFile(path: string): boolean {
  return ['md', 'markdown', 'mdx', 'mdown', 'mkd'].includes(extension(baseName(path)));
}

/** A highlighted piece of one line; `scope` is highlight.js's class without `hljs-` (`keyword`, `title.function`, …). */
export type CodeToken = { text: string; scope?: string };

/** The language a Markdown fence names, when this module can highlight it. */
export function fenceLanguage(name: string | undefined): HighlightLanguage {
  const key = (name ?? '').trim().toLowerCase();
  if (!key) return 'plaintext';
  // Fences use names and aliases (`ts`, `sh`, `html`): resolve them to the registered grammar.
  const grammar = hljs.getLanguage(key);
  const bundled = grammar ? BUNDLED.find((language) => hljs.getLanguage(language) === grammar) : undefined;
  return bundled ?? EXTENSIONS[key] ?? 'plaintext';
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", '#39': "'" };

function decode(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#x27|#39);/g, (_, entity: string) => ENTITIES[entity] ?? '');
}

/**
 * The code's lines as tokens. highlight.js returns HTML made only of
 * `<span class="hljs-…">` and escaped text; nested spans take the innermost
 * scope, and spans that run across lines (block comments, strings) are split
 * per line. Too-large input and plain text come back unhighlighted.
 */
export function highlightLines(code: string, language: HighlightLanguage): CodeToken[][] {
  const plain = () => code.split('\n').map((line) => [{ text: line }]);
  if (language === 'plaintext' || code.length > HIGHLIGHT_MAX_CHARS) return plain();
  let lineCount = 1;
  for (let index = code.indexOf('\n'); index >= 0; index = code.indexOf('\n', index + 1)) {
    lineCount += 1;
    if (lineCount > HIGHLIGHT_MAX_LINES) return plain();
  }
  let html: string;
  try {
    html = hljs.highlight(code, { language, ignoreIllegals: true }).value;
  } catch {
    // A grammar the engine cannot run (a regex feature it lacks) shows the code uncoloured.
    return plain();
  }
  const lines: CodeToken[][] = [[]];
  const scopes: (string | undefined)[] = [];
  const push = (text: string) => {
    const scope = scopes[scopes.length - 1];
    const parts = decode(text).split('\n');
    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part) lines[lines.length - 1].push(scope ? { text: part, scope } : { text: part });
    });
  };
  const tag = /<span class="([^"]*)">|<\/span>/g;
  let last = 0;
  for (let match = tag.exec(html); match; match = tag.exec(html)) {
    if (match.index > last) push(html.slice(last, match.index));
    if (match[1] !== undefined) {
      const scope = match[1].split(/\s+/).map((name) => name.replace(/^hljs-/, '').replace(/_+$/, '')).filter(Boolean).join('.');
      scopes.push(scope || scopes[scopes.length - 1]);
    } else {
      scopes.pop();
    }
    last = tag.lastIndex;
  }
  if (last < html.length) push(html.slice(last));
  return lines;
}
