/**
 * Text that will be shown in capitals. Greek capitals never carry accent marks (docs/design-guidelines.md), and the
 * browser keeps them when it only changes the case, so the accent comes off here. Other languages keep theirs.
 */
export const forCaps = (s: string) => s.normalize("NFD").replace(/([\u0370-\u03FF])\u0301/g, "$1").normalize("NFC");
