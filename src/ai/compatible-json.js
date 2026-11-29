// Unwrap a single response object without changing its keys or values.
export function unwrapCompatibleJson(raw) {
  const text = raw.replace(/^\s*(?:<think>[\s\S]*?<\/think>\s*)+/i, '').trim();
  if (text.startsWith('{') && text.endsWith('}')) {
    try { JSON.parse(text); return text; } catch { /* Try a single wrapped object. */ }
  }
  const fences = [...text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/gi)];
  if (fences.length > 1) return raw;
  const fence = fences[0];
  const outside = fence ? text.slice(0, fence.index) + text.slice(fence.index + fence[0].length) : '';
  if (/[{}]|```/.test(outside)) return raw;
  const candidate = fence ? fence[1].trim() : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  if (!candidate.startsWith('{')) return raw;
  try { JSON.parse(candidate); return candidate; } catch { return raw; }
}
