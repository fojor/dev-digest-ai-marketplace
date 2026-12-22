import { test } from "node:test";
import assert from "node:assert/strict";
import { renderMarkdown, rewriteUrl } from "./markdown.ts";

const ctx = { repo: "o/r", baseDir: "plugins/p/skills/s" };

test("raw <script>, event handlers and javascript: links are removed", async () => {
  const html = await renderMarkdown(
    '# Hi\n\n<script>alert(1)</script>\n\n<img src="x" onerror="alert(1)">\n\n[click](javascript:alert(1)) <iframe src="https://evil"></iframe>',
    ctx,
  );
  assert.ok(!html.includes("<script"), html);
  assert.ok(!html.includes("onerror"), html);
  assert.ok(!html.includes("javascript:"), html);
  assert.ok(!html.includes("<iframe"), html);
  assert.ok(html.includes("<h3"), html); // headings nest under the page's h1 and section h2
});

test("relative links and images point to GitHub", async () => {
  const html = await renderMarkdown("[ref](reference.md#top) ![img](./img/a.png) [up](../../README.md) [root](/README.md)", ctx);
  assert.ok(html.includes('href="https://github.com/o/r/blob/main/plugins/p/skills/s/reference.md#top"'), html);
  assert.ok(html.includes('src="https://raw.githubusercontent.com/o/r/main/plugins/p/skills/s/img/a.png"'), html);
  assert.ok(html.includes('href="https://github.com/o/r/blob/main/plugins/p/README.md"'), html);
  assert.ok(html.includes('href="https://github.com/o/r/blob/main/README.md"'), html);
});

test("absolute URLs and anchors are kept", () => {
  assert.equal(rewriteUrl("https://example.com/a", ctx, "link"), "https://example.com/a");
  assert.equal(rewriteUrl("mailto:a@b.c", ctx, "link"), "mailto:a@b.c");
  assert.equal(rewriteUrl("#section", ctx, "link"), "#section");
});

test("GitHub-flavoured tables render", async () => {
  const html = await renderMarkdown("| a | b |\n| - | - |\n| 1 | 2 |", ctx);
  assert.ok(html.includes("<table>"), html);
});
