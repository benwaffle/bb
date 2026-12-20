import { parse } from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import { expect, it } from "vitest";
import { frameDocument, frameTheme } from "./frame";

type Node = DefaultTreeAdapterTypes.Node;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type Element = DefaultTreeAdapterTypes.Element;

const HTML_NS = "http://www.w3.org/1999/xhtml";
const options = {
  theme: frameTheme("dark", (token) => `value-of(${token})`),
  baseHref: "http://bb.test/api/v1/files/charts/a.html",
};

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

function childrenOf(node: Node): Node[] {
  if (isElement(node) && node.tagName === "template") {
    return node.namespaceURI === HTML_NS
      ? (node as DefaultTreeAdapterTypes.Template).content.childNodes
      : node.childNodes;
  }
  return "childNodes" in node ? node.childNodes : [];
}

function textOf(node: Node): string {
  return childrenOf(node)
    .map((child) =>
      "value" in child && child.nodeName === "#text" ? child.value : "",
    )
    .join("");
}

function keyOf(node: Node, withText = true): string {
  if (!isElement(node)) {
    return `${node.nodeName}:${"value" in node ? node.value : "data" in node ? node.data : ""}`;
  }
  return JSON.stringify([
    node.namespaceURI,
    node.tagName,
    node.attrs.map((a) => [a.prefix ?? "", a.name, a.value]),
    withText ? textOf(node) : "",
  ]);
}

function documentChild(parent: ParentNode, name: string): Element | undefined {
  return parent.childNodes.find(
    (child): child is Element => isElement(child) && child.tagName === name,
  );
}

function rootElements(doc: ParentNode) {
  const html = documentChild(doc, "html");
  return {
    html,
    head: html && documentChild(html, "head"),
    body: html && documentChild(html, "body"),
  };
}

function pageContent(doc: ParentNode, skip: Set<Node>): string {
  const sequence: string[] = [];
  const comments: string[] = [];
  const { html, head, body } = rootElements(doc);
  const structural = new Set<Node>(
    [html, head, body].filter((n) => n !== undefined),
  );
  const walk = (node: Node) => {
    for (const child of childrenOf(node)) {
      if (skip.has(child)) continue;
      if (child.nodeName === "#comment") {
        comments.push(keyOf(child));
      } else if (child.nodeName === "#text" && "value" in child) {
        const last = sequence.length - 1;
        const value = child.value.replace(/\s+/g, "");
        if (sequence[last]?.startsWith("text:")) sequence[last] += value;
        else if (value) sequence.push(`text:${value}`);
      } else if (isElement(child)) {
        if (!structural.has(child)) sequence.push(keyOf(child, false));
        walk(child);
      }
    }
  };
  walk(doc);
  return JSON.stringify({
    sequence,
    comments: comments.sort(),
    html: html?.attrs,
    body: body?.attrs,
  });
}

const reference = rootElements(parse(frameDocument("<p>x</p>", options)));
const injected = (reference.head?.childNodes ?? []).map(keyOf);
const themeAndBootstrap = injected.slice(-2);

function misplacement(page: string): string | undefined {
  const framed = parse(frameDocument(page, options));
  const { head } = rootElements(framed);
  if (!head) return "no head";
  const ours = new Set<Node>();
  let at = 0;
  for (const [index, key] of injected.entries()) {
    const node = head.childNodes[at];
    if (node && keyOf(node) === key) {
      ours.add(node);
      at++;
    } else if (index >= injected.length - 2) {
      return "the theme style or bootstrap script is not first in the head";
    }
  }
  if (pageContent(parse(page), new Set()) !== pageContent(framed, ours)) {
    return "the page's own content changed";
  }
  let copies = 0;
  const count = (node: Node) => {
    for (const child of childrenOf(node)) {
      if (!ours.has(child) && themeAndBootstrap.includes(keyOf(child)))
        copies++;
      count(child);
    }
  };
  count(framed);
  return copies > 0 ? "a second theme style or bootstrap script" : undefined;
}

const LIVE_CLIENT = '<script src="build.live.js"></script>';

it("does not insert the head markup at a <head> inside an attribute value", () => {
  for (const page of [
    `<p title="<head>" x="<script>/*">${LIVE_CLIENT}`,
    `<p title="<head>" x="<script><!--<script>\nx=\`">${LIVE_CLIENT}\`;\n-->">`,
    `<p title='<head>'><script>var x = 1;</script>`,
    `<p title=<head>><script>var x = 1;</script>`,
    `<html x="<head>"><body><script>var x = "</script>";</script></body></html>`,
    `<!doctype html><html><head x=">" y="<head>"><title>t</title></head><body>"</body></html>`,
    `<!doctype html \"><head>\"><p title="<head>">x</p>`,
  ]) {
    expect(misplacement(page), page).toBeUndefined();
  }
});

it("only treats the page's leading <html> and <head> tags as its own", () => {
  expect(
    frameDocument(`<p title="<head>">x</p>`, options).startsWith(
      "<!doctype html><head><meta charset",
    ),
  ).toBe(true);
  const late = "<!doctype html><title>t</title><head><p>x</p>";
  expect(frameDocument(late, options)).toMatch(
    /^<!doctype html><head><meta charset.*<\/head><title>t<\/title><head><p>x<\/p>$/s,
  );
  expect(frameDocument("<html><!-- c --><head/>x", options)).toMatch(
    /^<html><!-- c --><head\/><meta charset/,
  );
  expect(frameDocument("\uFEFF<!doctype html><head>", options)).toMatch(
    /^<!doctype html><head><meta charset.*<\/head>\uFEFF<!doctype html><head>$/s,
  );
  for (const page of [
    "<html><!-- c --><head/>x",
    '<?xml version="1.0"?>\n<html><head></head></html>',
    "\uFEFF<!doctype html><head>",
    "<!--><head><p>x</p>",
  ]) {
    expect(misplacement(page), page).toBeUndefined();
  }
});

it("leaves ordinary pages framed exactly as before", () => {
  const markup = frameDocument("<head>", options).slice("<head>".length);
  const cases: [page: string, framed: string][] = [
    [
      '<!DOCTYPE html>\n<html lang="en">\n<head>\n<title>t</title>',
      `<!DOCTYPE html>\n<html lang="en">\n<head>${markup}\n<title>t</title>`,
    ],
    [
      "<!-- x -->\n<HTML><HEAD profile=x>",
      `<!-- x -->\n<HTML><HEAD profile=x>${markup}`,
    ],
    ["<html lang=en><body>x", `<html lang=en><head>${markup}</head><body>x`],
    ["<!doctype html>\n<p>x", `<!doctype html><head>${markup}</head>\n<p>x`],
    ["<p>x", `<!doctype html><head>${markup}</head><p>x`],
  ];
  for (const [page, framed] of cases)
    expect(frameDocument(page, options)).toBe(framed);
});

const FRAGMENTS = [
  "<!doctype html>",
  "<!DOCTYPE html>",
  "<html>",
  '<html lang="en">',
  "<head>",
  "<HEAD>",
  "<head/>",
  "<head\n>",
  "</head>",
  "<body>",
  " ",
  "\n",
  "<!-- <head> -->",
  "<!-->",
  "<!--->",
  "<!--",
  "-->",
  "--!>",
  '<?xml version="1.0"?>',
  "<!x <head>>",
  '<p title="<head>">',
  "<p title='<head>'>",
  "<p title=<head>>",
  '<p x="',
  '"',
  "'",
  ">",
  "<",
  "/",
  "=",
  "<script>",
  "</script>",
  "<!--<script>",
  "<style>",
  "</style>",
  "<textarea>",
  "<title>",
  "</title>",
  "<template>",
  "</template>",
  "<svg>",
  "<math>",
  "<select>",
  "<plaintext>",
  "<noscript>",
  "<xmp>",
  "<iframe>",
  "<![CDATA[",
  "]]>",
  "text",
  '<html x="<head>">',
  '<head x="\'">',
  "<col>",
  "<table>",
  '<head x=">"',
  "\uFEFF",
  "<b",
  "<html",
  "<head",
  ' a="<head>"',
  "<meta charset=utf-8>",
  "<base href=/x/>",
  "<frameset>",
  "</x>",
  '<!doctype html ">">',
  "<!---->",
];

function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

it("places the head markup where parse5 reads it as the head, on random pages", () => {
  const random = seeded(1);
  const failures: string[] = [];
  for (let i = 0; i < 3000; i++) {
    let page = "";
    const count = 1 + Math.floor(random() * 12);
    for (let j = 0; j < count; j++) {
      page += FRAGMENTS[Math.floor(random() * FRAGMENTS.length)];
    }
    const reason = misplacement(page);
    if (reason) failures.push(`${JSON.stringify(page)}: ${reason}`);
  }
  expect(failures).toEqual([]);
});

it("frames 5 MiB adversarial pages in linear time", () => {
  const size = 5 * 1024 * 1024;
  const fill = (prefix: string, unit: string) =>
    prefix + unit.repeat(Math.ceil(size / unit.length));
  for (const page of [
    fill("<html", ' a="b"'),
    fill("<html a=", "x"),
    fill("<!--", "-"),
    fill("<!--", "--x"),
    fill("", "<!---->"),
    fill("", "<html>"),
    fill("<html", " a="),
    fill("", "<meta "),
    fill("", "<meta name "),
    fill("<script></script", " "),
    fill("", '<p title="<head>">'),
  ]) {
    const started = performance.now();
    frameDocument(page, options);
    expect(performance.now() - started, page.slice(0, 20)).toBeLessThan(5000);
  }
}, 120_000);
