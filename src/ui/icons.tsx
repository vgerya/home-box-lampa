const P: Record<string, string> = {
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  search: 'M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM15.5 15.5L21 21', tv: 'M3 7h18v12H3zM8 3l4 4 4-4',
  download: 'M12 3v12M7 10.5l5 5 5-5M4 20h16', bookmark: 'M6 3h12v18l-6-4.5L6 21z',
  heart: 'M12 20.5S3.5 15.6 3.5 9.4C3.5 6.4 5.7 4.5 8 4.5c1.8 0 3.2 1 4 2.5.8-1.500 2.200-2.500 4-2.500 2.300 0 4.500 1.900 4.500 4.900 0 6.200-8.500 11.100-8.500 11.100z',
  clock: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5.500l3.500 2', gear: 'M10.3 5.1L10.6 2.5L13.4 2.5L13.7 5.1L15.7 5.9L17.7 4.3L19.7 6.3L18.1 8.3L18.9 10.3L21.5 10.6L21.5 13.4L18.9 13.7L18.1 15.7L19.7 17.7L17.7 19.7L15.7 18.1L13.7 18.9L13.4 21.5L10.6 21.5L10.3 18.9L8.3 18.1L6.3 19.7L4.3 17.7L5.9 15.7L5.1 13.7L2.5 13.4L2.5 10.6L5.1 10.3L5.9 8.3L4.3 6.3L6.3 4.3L8.3 5.9zM12 8.8a3.2 3.2 0 100 6.4 3.200 3.200 0 000-6.400z',
  back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', down: 'M5 9l7 7 7-7', check: 'M4.500 12.500l5 5 10-11', plus: 'M12 5v14M5 12h14', edit: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
  close: 'M6 6l12 12M18 6L6 18', trash: 'M4 7h16M9 7V4h6v3M6.500 7l1 13h9l1-13', external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  refresh: 'M20 11a8 8 0 10-2 6M20 4v7h-7', wifi: 'M3 9.500a13 13 0 0118 0M6.500 13a8 8 0 0111 0M12 17.500v.1', film: 'M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4',
  person: 'M12 4a4 4 0 100 8 4 4 0 000-8zM4.500 20.500c.8-4 3.800-6 7.500-6s6.700 2 7.500 6', bolt: 'M13 3L5 14h6l-1 7 8-11h-6z', sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5',
  list: 'M4 6h16M4 12h16M4 18h16', server: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.1M8 17h.1', key: 'M8 11a4 4 0 100 8 4 4 0 000-8zM11 12l8.500-8.500M16 7l3 3', share: 'M12 15V3M7.500 7L12 3l4.500 4M5 12v8h14v-8',
  info: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v6M12 7.500v.1', cloud: 'M7 18.500a4.500 4.500 0 01-.5-9 6 6 0 0111.500 1.500 3.800 3.800 0 01-.5 7.500z', warn: 'M12 4l9.500 16h-19zM12 10v5M12 17.500v.1',
};
const SOLID: Record<string, string> = {
  play: 'M7 4.500v15l12.500-7.500z', pause: 'M6.500 5h4v14h-4zM13.500 5h4v14h-4z', star: 'M12 3.500l2.600 5.600 6 .7-4.500 4.100 1.200 6-5.300-3-5.300 3 1.200-6L3.400 9.800l6-.7z', up: 'M12 6l7 12H5z', dn: 'M12 18L5 6h14z',
};
export type IconName = string;
export function Icon({ n, fill }: { n: IconName; fill?: boolean }) {
  const s = SOLID[n];
  return (
    <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" fill={s || fill ? 'currentColor' : 'none'} stroke={s ? 'none' : 'currentColor'} stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d={s || P[n]} />
    </svg>
  );
}

/** Logo: a pendant shade that is also the roof of a house; its light is a bulb with a play mark cut out. */
export function Lamp({ lit = 1, cls }: { lit?: number; cls?: string }) {
  return (
    <svg class={'lamp ' + (cls || '')} viewBox="0 0 64 80" aria-hidden="true">
      <path d="M32 0v15" stroke="#8C8578" stroke-width="2.600" />
      <path d="M28 13h8v5h-8z" fill="#D8CFBF" />
      <path class="lamp-light" style={{ opacity: 0.12 + lit * 0.88 }} fill="#FFE8BD" fill-rule="evenodd" d="M24 40h16c0 3 2 5 5 8a19 19 0 1 1-26 0c3-3 5-5 5-8zM26 52v19l16-9.5z" />
      <path d="M32 17c13 3 23 11 29 23.500H3C9 28 19 20 32 17z" fill="#F2A63B" />
      <path d="M32 17c-7.500 4-12 12.500-13.500 23.500H3C9 28 19 20 32 17z" fill="#FFC266" />
    </svg>
  );
}
