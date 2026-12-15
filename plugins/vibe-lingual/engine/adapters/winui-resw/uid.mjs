// The Uid naming policy for the WinUI writer (KTD-8).
//
// One Uid per element. A Uid has no dot (a dot is a path separator in the
// resource loader). A Uid collision is staged, never given a number suffix.
//
// `element` (second argument of uidFor) names the element a site belongs to:
//   { key, name?, firstValue? }
//   key        any string unique per element in the file; the same key always
//              gets the same Uid. Defaults to file:line:elementName.
//   name       the element's x:Name, if any (the sites do not carry it).
//   firstValue the element's first display value; defaults to the site's text.

import { basename } from 'node:path';

const SUFFIXES = ['View', 'Dialog', 'Page', 'Window'];

export function defaultPrefix(relPosix) {
  const base = basename(relPosix).replace(/\.xaml$/i, '');
  for (const suffix of SUFFIXES) {
    if (base.length > suffix.length && base.endsWith(suffix)) return base.slice(0, -suffix.length);
  }
  return base;
}

// PascalCase over letters and digits only; the first `limit` words.
function pascal(text, limit) {
  const words = String(text ?? '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .slice(0, limit);
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join('');
}

const clean = (s) => String(s).replace(/\./g, '');

export class UidRegistry {
  constructor({ policy = 'automationId-first', prefix, existingKeys, file } = {}) {
    if (policy !== 'automationId-first' && policy !== 'generated') {
      throw new Error(`unknown Uid policy: ${policy}`);
    }
    this.policy = policy;
    this.prefix = prefix ?? (file ? defaultPrefix(file) : null);
    this.existingPrefixes = new Set();
    for (const k of existingKeys ?? []) {
      const dot = k.indexOf('.');
      this.existingPrefixes.add(dot === -1 ? k : k.slice(0, dot));
    }
    this.byElement = new Map(); // element key -> result
    this.taken = new Set(); // Uids claimed in this file
  }

  uidFor(site, element = {}) {
    const key = element.key ?? `${site.file}:${site.line}:${site.elementName}`;
    if (this.byElement.has(key)) return this.byElement.get(key);
    const result = this.#compute(site, element);
    this.byElement.set(key, result);
    return result;
  }

  #compute(site, element) {
    // An element's own x:Uid is kept as written.
    if (site.uid) {
      if (site.uid.includes('.')) return { staged: 'uid-invalid' };
      if (this.taken.has(site.uid)) return { staged: 'uid-collision' };
      this.taken.add(site.uid);
      return { uid: site.uid };
    }

    let uid = null;
    const id = site.automationId;
    if (this.policy === 'automationId-first' && id && !/[.\s]/.test(id)) uid = id;

    if (uid === null) {
      const thing = element.name
        ? pascal(element.name, Infinity)
        : pascal(element.firstValue ?? site.text, 3);
      if (!thing) return { staged: 'uid-unnameable' };
      const prefix = this.prefix ?? defaultPrefix(site.file);
      uid = clean(prefix) + thing;
    }

    if (this.taken.has(uid) || this.existingPrefixes.has(uid)) return { staged: 'uid-collision' };
    this.taken.add(uid);
    return { uid };
  }
}
