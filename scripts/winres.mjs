// A Windows resource object (.syso) with the app icon, so `go build` gives HomeBoxLampa.exe its picture.
// Written by hand to avoid windres/rsrc: one COFF section ".rsrc" with RT_ICON + RT_GROUP_ICON, the PNG inside.

const MACHINE = { amd64: 0x8664, arm64: 0xaa64 };
const ADDR32NB = { amd64: 3, arm64: 2 }; // the linker turns these offsets into image RVAs

/** @param {Buffer} png a 256×256 PNG; Windows Vista and later read PNG icons. */
export function iconSyso(png, arch) {
  if (!MACHINE[arch]) throw new Error('winres: unknown arch ' + arch);
  const RT_ICON = 3, RT_GROUP_ICON = 14, LANG = 0x0409;
  const dir = (entries) => {
    const b = Buffer.alloc(16 + 8 * entries.length);
    b.writeUInt16LE(entries.length, 14); // all entries are ids
    entries.forEach(([id, off], i) => { b.writeUInt32LE(id, 16 + 8 * i); b.writeUInt32LE(off >>> 0, 20 + 8 * i); });
    return b;
  };
  const SUB = 0x80000000;
  // fixed layout: root(32) icon type(24) group type(24) icon lang(24) group lang(24) two data entries(32)
  const root = 0, tIcon = 32, tGroup = 56, lIcon = 80, lGroup = 104, eIcon = 128, eGroup = 144, data = 160;
  const pad8 = (n) => (n + 7) & ~7;
  const group = Buffer.alloc(20); // GRPICONDIR + one GRPICONDIRENTRY
  group.writeUInt16LE(1, 2); group.writeUInt16LE(1, 4);
  group.writeUInt8(0, 6); group.writeUInt8(0, 7); // 0 means 256
  group.writeUInt16LE(1, 10); group.writeUInt16LE(32, 12); group.writeUInt32LE(png.length, 14); group.writeUInt16LE(1, 18);
  const iconAt = data, groupAt = pad8(iconAt + png.length), end = pad8(groupAt + group.length);
  const entry = (off, size) => { const b = Buffer.alloc(16); b.writeUInt32LE(off, 0); b.writeUInt32LE(size, 4); return b; };
  const raw = Buffer.alloc(end);
  [[root, dir([[RT_ICON, SUB | tIcon], [RT_GROUP_ICON, SUB | tGroup]])],
    [tIcon, dir([[1, SUB | lIcon]])], [tGroup, dir([[1, SUB | lGroup]])],
    [lIcon, dir([[LANG, eIcon]])], [lGroup, dir([[LANG, eGroup]])],
    [eIcon, entry(iconAt, png.length)], [eGroup, entry(groupAt, group.length)],
    [iconAt, png], [groupAt, group]].forEach(([at, b]) => b.copy(raw, at));

  const relocs = [eIcon, eGroup].map((at) => { const b = Buffer.alloc(10); b.writeUInt32LE(at, 0); b.writeUInt32LE(0, 4); b.writeUInt16LE(ADDR32NB[arch], 8); return b; });
  const rawAt = 20 + 40, relAt = rawAt + raw.length, symAt = relAt + 10 * relocs.length;
  const fh = Buffer.alloc(20);
  fh.writeUInt16LE(MACHINE[arch], 0); fh.writeUInt16LE(1, 2); fh.writeUInt32LE(symAt, 8); fh.writeUInt32LE(1, 12);
  const sh = Buffer.alloc(40);
  sh.write('.rsrc', 0, 'latin1'); sh.writeUInt32LE(raw.length, 16); sh.writeUInt32LE(rawAt, 20); sh.writeUInt32LE(relAt, 24);
  sh.writeUInt16LE(relocs.length, 32); sh.writeUInt32LE(0x40000040, 36); // initialized data, readable
  const sym = Buffer.alloc(18);
  sym.write('.rsrc', 0, 'latin1'); sym.writeInt16LE(1, 12); sym.writeUInt8(3, 16); // section 1, IMAGE_SYM_CLASS_STATIC
  const strings = Buffer.alloc(4); strings.writeUInt32LE(4, 0);
  return Buffer.concat([fh, sh, raw, ...relocs, sym, strings]);
}
