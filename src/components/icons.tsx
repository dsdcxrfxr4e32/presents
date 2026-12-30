/**
 * Small line icons, drawn in the colour and at the size of the text around them, in place of typed symbols such as
 * a pencil or an arrow, which every computer draws in its own way (founder, 27 Dec 2026).
 */
type P = { className?: string; size?: string | number };
const Svg = ({ className, size = "1em", children }: P & { children: React.ReactNode }) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className} style={{ display: "inline-block", verticalAlign: "-0.125em", flex: "none" }}>
    {children}
  </svg>
);

export const IconPencil = (p: P) => <Svg {...p}><path d="M10.6 2.9l2.5 2.5M2.75 13.25l.6-3.1 7.9-7.9a1.1 1.1 0 0 1 1.6 0l.9.9a1.1 1.1 0 0 1 0 1.6l-7.9 7.9z" /></Svg>;
export const IconOut = (p: P) => <Svg {...p}><path d="M5 11L11 5M6 5h5v5" /></Svg>;
export const IconBack = (p: P) => <Svg {...p}><path d="M13 8H3M7 4L3 8l4 4" /></Svg>;
export const IconClose = (p: P) => <Svg {...p}><path d="M4 4l8 8M12 4l-8 8" /></Svg>;
/** Zen mode: four corners that open out, or close in to leave it. */
export const IconZen = ({ on, ...p }: P & { on?: boolean }) => (
  <Svg {...p}><path d={on ? "M6 2.5V6H2.5M10 2.5V6h3.5M6 13.5V10H2.5M10 13.5V10h3.5" : "M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"} /></Svg>
);
export const IconCheck = (p: P) => <Svg {...p}><path d="M3.5 8.5l3 3 6-7" /></Svg>;
export const IconNext = (p: P) => <Svg {...p}><path d="M6 3.5L10.5 8 6 12.5" /></Svg>;
export const IconUp = (p: P) => <Svg {...p}><path d="M8 13V3M4 7l4-4 4 4" /></Svg>;
export const IconDown = (p: P) => <Svg {...p}><path d="M8 3v10M4 9l4 4 4-4" /></Svg>;
/** A pushpin: leaning while the panel hides itself, upright and filled while it is kept open. */
export const IconPin = ({ on, ...p }: P & { on?: boolean }) => (
  <Svg {...p}><g transform={on ? undefined : "rotate(40 8 8)"}><path d="M5.5 2h5M6.5 2v4.2L4.5 9h7L9.5 6.2V2z" fill={on ? "currentColor" : "none"} /><path d="M8 9v5" /></g></Svg>
);
