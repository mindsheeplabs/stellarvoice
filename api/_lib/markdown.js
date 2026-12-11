// Markdown for AI agents. When a request's Accept header asks for text/markdown, the server sends the
// same page as Markdown instead of HTML. The Markdown is made on the fly from the very HTML file that a
// browser would get, so the two can never drift apart. Nothing here is a second copy of the content.
// (No default export on purpose: server.js auto-mounts default exports under /api.)
import { readFileSync, statSync } from 'node:fs'
import { parse } from 'node-html-parser'
import { NodeHtmlMarkdown } from 'node-html-markdown'

// Things a reader of plain text does not need: menus, scripts, styles, pictures, buttons, forms, pop-ups.
const STRIP = [
  'script', 'style', 'noscript', 'template', 'img', 'picture', 'svg', 'canvas', 'video', 'audio', 'iframe',
  'nav', '.nav', '.navbar', 'dialog', 'form', 'button', 'input', 'select', 'textarea',
  '.previewbar', '.hamburger', '.wave', '.pbar', '.arrows', '.swipe-hint',
  'a[href^="#"]', 'a[data-book]',   // on-page jump links and booking buttons do nothing in plain text
].join(', ')

const nhm = new NodeHtmlMarkdown({ bulletMarker: '-', maxConsecutiveNewlines: 2, useLinkReferenceDefinitions: false })
const cache = new Map()   // file -> { mtimeMs, markdown }

const text = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
const yaml = (s) => `"${text(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

/** True when the client asked for Markdown (curl, AI agents, reading tools). */
export function wantsMarkdown(req) {
  return /(^|[\s,])text\/markdown(\s*;\s*q=(?!0(\.0+)?\s*(,|$))[^,]*)?\s*(,|$)/i.test(String(req.headers.accept ?? ''))
}

/** The Markdown for one HTML file on disk, with a small header taken from the page's own <head>. */
export function markdownForFile(file) {
  const { mtimeMs } = statSync(file)
  const hit = cache.get(file)
  if (hit && hit.mtimeMs === mtimeMs) return hit.markdown

  const root = parse(readFileSync(file, 'utf8'), { comment: false })
  const title = text(root.querySelector('title')?.text)
  const description = text(root.querySelector('meta[name="description"]')?.getAttribute('content'))
  const url = text(root.querySelector('link[rel="canonical"]')?.getAttribute('href'))

  const body = root.querySelector('body') ?? root
  body.querySelectorAll(STRIP).forEach((el) => el.remove())
  // In a table cell the small print sits on its own line under the main value. Markdown cells are one
  // line, so put it in brackets after the value instead of letting the two run together.
  body.querySelectorAll('td small, th small').forEach((el) => {
    const note = text(el.text)
    el.replaceWith(note ? ` (${note})` : '')
  })
  // An FAQ is a closed <details> in the browser. Write each one out as a question heading and its answer.
  body.querySelectorAll('details').forEach((d) => {
    const q = d.querySelector('summary')
    const question = text(q?.text)
    q?.remove()
    d.replaceWith(`<h3>${question}</h3>${d.innerHTML}`)
  })

  const content = nhm.translate(body.innerHTML).replace(/\n{3,}/g, '\n\n').trim()
  const head = ['---', title && `title: ${yaml(title)}`, description && `description: ${yaml(description)}`, url && `url: ${url}`, '---']
    .filter(Boolean).join('\n')
  const markdown = `${head}\n\n${content}\n`
  cache.set(file, { mtimeMs, markdown })
  return markdown
}

/** Send a page: Markdown if it was asked for, otherwise the HTML file exactly as before. */
export function sendPage(req, res, file) {
  res.setHeader('Vary', 'Accept')   // the same address has two forms; caches must keep them apart
  if (wantsMarkdown(req)) {
    try {
      const markdown = markdownForFile(file)
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
      res.setHeader('X-Robots-Tag', 'noindex')   // search engines index the HTML page, not this copy
      return res.send(markdown)
    } catch (e) {
      console.error('[markdown]', file, e)   // fall through to HTML rather than fail the request
    }
  }
  return res.sendFile(file)
}
