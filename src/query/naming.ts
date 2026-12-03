// How a prop is named: the layer's own name or role, else what its values look
// like (price, time, date, code, number), else its place among the texts
// (title, subtitle, detail). Never `card-text-3`: an agent filling an instance
// reads these names. Shared by componentize and similar.

export function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'value'
}

const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i

/** A prop's name: the layer's own name or role, else what its text looks like, else its place. */
export function propName(el: Element, values: string[], used: Set<string>, textIndex: number): string {
  const own = el.getAttribute('name') ?? el.getAttribute('role')
  let name = own && !/^(text|img|image|frame|rectangle|group|vector)\s*\d*$/i.test(own) ? slug(own) : ''
  if (!name && el.tagName === 'img') name = 'image'
  if (!name) {
    const all = (test: (value: string) => boolean) => values.length > 0 && values.every(test)
    if (all((value) => /^[$€£¥₹]\s?[\d.,]+|[\d.,]+\s?[$€£¥₹]$/.test(value.trim()))) name = 'price'
    else if (all((value) => /^\d{1,2}:\d{2}(\s?[ap]m)?$/i.test(value.trim()))) name = 'time'
    else if (all((value) => MONTH.test(value) || /^\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?$/.test(value.trim()))) name = 'date'
    else if (all((value) => /^[A-Z]{3}$/.test(value.trim()))) name = 'code'
    else if (all((value) => /^[\d.,%+-]+$/.test(value.trim()))) name = 'number'
    else name = ['title', 'subtitle', 'detail'][textIndex] ?? `text-${textIndex + 1}`
  }
  let unique = name
  for (let n = 2; used.has(unique); n += 1) unique = `${name}-${n}`
  used.add(unique)
  return unique
}

