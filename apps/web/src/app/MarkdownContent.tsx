import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { parseIntelligenceVisual } from "@tavelle/contracts";
import { IntelligenceVisualCard, IntelligenceVisualSkeleton } from "./IntelligenceVisual";

type MdBlock =
  | { type: "heading"; level: 2 | 3 | 4 | 5; text: string }
  | { type: "code"; lang: string; code: string; closed: boolean }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "quote"; lines: string[] }
  | { type: "hr" }
  | { type: "paragraph"; lines: string[] };

const SAFE_EXTERNAL_URL = /^(?:https?:\/\/|mailto:)/i;

function isVizLang(lang: string): boolean {
  return ["tavelle-viz", "viz", "tavelle-chart"].includes(lang.toLowerCase());
}

function looksLikeStreamingViz(lang: string, code: string): boolean {
  const cleanLang = lang.toLowerCase();
  if (cleanLang !== "" && cleanLang !== "json") return false;
  return /"type"\s*:\s*"(?:metrics|bar|line|donut|timeline)"/.test(code);
}

function isSafeInternalPath(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//");
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function isTableRowCandidate(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes("|") && trimmed.length >= 2;
}

function isHrLine(line: string): boolean {
  return /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line);
}

function collectIndentedList(
  lines: string[],
  startIdx: number,
  ordered: boolean,
): { items: string[]; nextIdx: number } {
  const itemRe = ordered ? /^\s{0,3}\d+[.)]\s+(.*)$/ : /^\s{0,3}(?:[-*•])\s+(.*)$/;
  const siblingRe = ordered ? /^\s*(?:```|[-*•]\s+)/ : /^\s*(?:```|\d+[.)]\s+)/;
  const items: string[] = [];
  let i = startIdx;

  while (i < lines.length) {
    const cur = lines[i] ?? "";
    const match = itemRe.exec(cur);
    if (match) {
      items.push(match[1] ?? "");
      i += 1;
      continue;
    }
    const lastIdx = items.length - 1;
    if (lastIdx >= 0 && /^\s{2,}\S/.test(cur) && !siblingRe.test(cur)) {
      items[lastIdx] = `${items[lastIdx] ?? ""} ${cur.trim()}`;
      i += 1;
      continue;
    }
    break;
  }
  return { items, nextIdx: i };
}

function parseBlocks(markdown: string): MdBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block (gracefully renders unclosed blocks during streaming).
    const fenceMatch = /^\s*```([^\s`]*)\s*$/.exec(line);
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      let closed = false;
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i] ?? "")) {
        codeLines.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length && /^\s*```\s*$/.test(lines[i] ?? "")) {
        closed = true;
        i += 1;
      }
      blocks.push({ type: "code", lang, code: codeLines.join("\n"), closed });
      continue;
    }

    // ATX Headings (# .. #### mapped to h2..h5 inside drawer).
    const headingMatch = /^\s{0,3}(#{1,4})\s+(.+?)\s*#*$/.exec(line);
    if (headingMatch) {
      const hashes = headingMatch[1] ?? "#";
      const depth = hashes.length;
      const level = (depth === 1 ? 2 : depth === 2 ? 3 : depth === 3 ? 4 : 5) as 2 | 3 | 4 | 5;
      blocks.push({ type: "heading", level, text: headingMatch[2] ?? "" });
      i += 1;
      continue;
    }

    if (isHrLine(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // GFM table: header line + separator row + optional body rows.
    const nextLine = lines[i + 1];
    if (
      nextLine !== undefined &&
      isTableRowCandidate(line) &&
      isTableSeparator(nextLine)
    ) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length) {
        const rowLine = lines[i] ?? "";
        if (!isTableRowCandidate(rowLine) || rowLine.trim() === "") break;
        const row = splitTableRow(rowLine);
        while (row.length < headers.length) row.push("");
        rows.push(row.slice(0, headers.length));
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Blockquote.
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i] ?? "")) {
        quoteLines.push((lines[i] ?? "").replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", lines: quoteLines });
      continue;
    }

    // Unordered list (-, *, •).
    if (/^\s{0,3}(?:[-*•])\s+/.test(line)) {
      const { items, nextIdx } = collectIndentedList(lines, i, false);
      blocks.push({ type: "list", ordered: false, items });
      i = nextIdx;
      continue;
    }

    // Ordered list (1. , 2. ).
    if (/^\s{0,3}\d+[.)]\s+/.test(line)) {
      const { items, nextIdx } = collectIndentedList(lines, i, true);
      blocks.push({ type: "list", ordered: true, items });
      i = nextIdx;
      continue;
    }

    // Paragraph: collect contiguous plain lines until blank or next block opener.
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? "";
      const afterNext = lines[i + 1];
      if (!next.trim()) break;
      if (
        /^\s*```/.test(next) ||
        /^\s{0,3}#{1,4}\s+/.test(next) ||
        isHrLine(next) ||
        /^\s*>\s?/.test(next) ||
        /^\s{0,3}(?:[-*•])\s+/.test(next) ||
        /^\s{0,3}\d+[.)]\s+/.test(next) ||
        (afterNext !== undefined && isTableRowCandidate(next) && isTableSeparator(afterNext))
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push({ type: "paragraph", lines: paraLines });
  }

  return blocks;
}

function renderInline(
  text: string,
  onNavigate?: () => void,
  keyPrefix = "in",
): ReactNode[] {
  const out: ReactNode[] = [];
  // Order matters: inline code, links, bold (** / __), strikethrough, *italic*, boundary _italic_.
  const tokenRe =
    /(`[^`\n]+`)|(\[([^\]\n]+)\]\(([^)\s]+)\))|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(~~[^~\n]+~~)|(\*[^*\s][^*\n]*?\*)|((?<![A-Za-z0-9])_[^_\s][^_\n]*?_(?![A-Za-z0-9]))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (match[1]) {
      out.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (match[2]) {
      const label = match[3] ?? "";
      const href = match[4] ?? "";
      if (isSafeInternalPath(href)) {
        out.push(
          <Link key={key} to={href} onClick={onNavigate}>
            {renderInline(label, onNavigate, `${key}-l`)}
          </Link>,
        );
      } else if (SAFE_EXTERNAL_URL.test(href)) {
        out.push(
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {renderInline(label, onNavigate, `${key}-a`)}
          </a>,
        );
      } else {
        out.push(label);
      }
    } else if (match[5]) {
      out.push(
        <strong key={key}>{renderInline(token.slice(2, -2), onNavigate, `${key}-b`)}</strong>,
      );
    } else if (match[6]) {
      out.push(
        <del key={key}>{renderInline(token.slice(2, -2), onNavigate, `${key}-s`)}</del>,
      );
    } else if (match[7] || match[8]) {
      out.push(
        <em key={key}>{renderInline(token.slice(1, -1), onNavigate, `${key}-i`)}</em>,
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    out.push(text.slice(lastIndex));
  }

  return out;
}

function renderLinesWithBreaks(lines: string[], onNavigate?: () => void, keyPrefix = "ln"): ReactNode {
  return lines.map((ln, idx) => (
    <Fragment key={`${keyPrefix}-${idx}`}>
      {idx > 0 && <br />}
      {renderInline(ln, onNavigate, `${keyPrefix}-${idx}`)}
    </Fragment>
  ));
}

/**
 * Safe, zero-dependency Markdown renderer for Tavelle Intelligence replies,
 * supporting streaming partial output, tables, fenced code, lists, quotes, and internal links.
 */
export function MarkdownContent({
  content,
  onNavigate,
  streaming = false,
}: {
  content: string;
  onNavigate?: () => void;
  streaming?: boolean;
}) {
  const blocks = parseBlocks(content);
  const cursor = streaming ? <span className="intel__cursor" aria-hidden="true" /> : null;
  const lastBlockIdx = blocks.length - 1;

  if (blocks.length === 0) {
    return <div className="intel-md">{cursor}</div>;
  }

  return (
    <div className="intel-md">
      {blocks.map((block, idx) => {
        const isLast = idx === lastBlockIdx;
        switch (block.type) {
          case "heading": {
            const inner = (
              <>
                {renderInline(block.text, onNavigate, `h-${idx}`)}
                {isLast ? cursor : null}
              </>
            );
            if (block.level === 2) return <h2 key={idx}>{inner}</h2>;
            if (block.level === 3) return <h3 key={idx}>{inner}</h3>;
            if (block.level === 4) return <h4 key={idx}>{inner}</h4>;
            return <h5 key={idx}>{inner}</h5>;
          }
          case "code": {
            const explicitViz = isVizLang(block.lang);
            const fallbackJsonViz =
              !explicitViz && (block.lang.toLowerCase() === "json" || block.lang === "");
            if ((explicitViz || looksLikeStreamingViz(block.lang, block.code)) && !block.closed && streaming) {
              return <IntelligenceVisualSkeleton key={idx} />;
            }
            if (explicitViz || fallbackJsonViz) {
              const visual = parseIntelligenceVisual(block.code);
              if (visual) {
                return (
                  <Fragment key={idx}>
                    <IntelligenceVisualCard visual={visual} onNavigate={onNavigate} />
                    {isLast ? cursor : null}
                  </Fragment>
                );
              }
              if (explicitViz) return null;
            }
            return (
              <pre key={idx} data-lang={block.lang || undefined}>
                <code>
                  {block.code}
                  {isLast ? cursor : null}
                </code>
              </pre>
            );
          }
          case "table":
            return (
              <div key={idx} className="intel-md__table-wrap">
                <table>
                  <thead>
                    <tr>
                      {block.headers.map((h, hIdx) => (
                        <th key={hIdx}>{renderInline(h, onNavigate, `th-${idx}-${hIdx}`)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx}>
                            {renderInline(cell, onNavigate, `td-${idx}-${rIdx}-${cIdx}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {isLast ? cursor : null}
              </div>
            );
          case "list": {
            const Tag = block.ordered ? "ol" : "ul";
            const lastItemIdx = block.items.length - 1;
            return (
              <Tag key={idx}>
                {block.items.map((item, iIdx) => (
                  <li key={iIdx}>
                    {renderInline(item, onNavigate, `li-${idx}-${iIdx}`)}
                    {isLast && iIdx === lastItemIdx ? cursor : null}
                  </li>
                ))}
              </Tag>
            );
          }
          case "quote":
            return (
              <blockquote key={idx}>
                <p>
                  {renderLinesWithBreaks(block.lines, onNavigate, `q-${idx}`)}
                  {isLast ? cursor : null}
                </p>
              </blockquote>
            );
          case "hr":
            return <hr key={idx} />;
          case "paragraph":
            return (
              <p key={idx}>
                {renderLinesWithBreaks(block.lines, onNavigate, `p-${idx}`)}
                {isLast ? cursor : null}
              </p>
            );
        }
      })}
    </div>
  );
}
