const icons = {
  upload: 'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6',
  open: 'M3 18V5h7l2 3h8v3M3 19l3-8h16l-3 8Z',
  save: 'M4 3h13l4 4v14H3V3Z M7 3v6h9V3M7 21v-8h10v8',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  book: 'M12 6C8 3 5 4 2 4v15c3-1 7-1 10 1 3-2 7-2 10-1V4c-3 0-6-1-10 2v14',
  grid: 'M3 3h18v18H3z M9 3v18m6 0V3M3 9h18m0 6H3',
  stack: 'm2 7 10-5 10 5-10 5z M2 12l10 5 10-5M2 17l10 5 10-5',
  undo: 'M8 4 3 9l5 5M4 9h11a6 6 0 0 1 0 12h-4',
  redo: 'm16 4 5 5-5 5m4-5H9a6 6 0 0 0 0 12h4',
  reset: 'M4 11a8 8 0 1 1 1 5M4 4v7h7',
  align: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5M9 12h6m-3-3v6',
  image: 'M3 4h18v16H3z M3 16l6-6 6 6 3-3 3 3M16 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
  compare: 'M12 2v20M9 5H3v14h6M15 5h6v14h-6',
  plus: 'M12 5v14M5 12h14',
  cross: 'm6 6 12 12m0-12L6 18',
  magic: 'm3 18 12-12 3 3L6 21z M12 9l3 3M6 3v5M3.5 5.5h5 M19 14v6m-3-3h6 M19 2v3m-1.5-1.5h3',
  refine: 'm11 2 2.6 7.4L21 12l-7.4 2.6L11 22l-2.6-7.4L1 12l7.4-2.6Z M20 2v5m-2.5-2.5h5',
  settings: 'M3 7h6m5 0h7M3 17h11m5 0h2M9 4h5v6H9zm5 10h5v6h-5z',
  shapes: 'M8 3 2 13h12z M3 16h8v6H3z M22 17a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  copy: 'M9 9h12v12H9z M5 15H3V3h12v2',
  up: 'm6 15 6-6 6 6',
  down: 'm6 9 6 6 6-6',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3',
  check: 'm4 13 5 5L20 6',
  zoom: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6m-14-11h6m-3-3v6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
};
export function Icon({name,size=17}:{name:keyof typeof icons;size?:number}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]}/></svg>;
}
