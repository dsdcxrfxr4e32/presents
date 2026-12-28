/**
 * How a person reads a request's number (founder, 28 Dec 2026, "one word each"): "Request 003", never "RFQ-PRJ001-003".
 * The saved number stays as it is; it is what tells two projects' requests apart.
 */
export const requestNo = (number: string) => /^RFQ-[A-Za-z0-9]+-(\d+)$/i.exec(number)?.[1] ?? number;
export const requestName = (number: string) => `Request ${requestNo(number)}`;
/** A quotation that came through a request carries the request's number until the supplier gives a reference of their own. */
export const quotationNo = (number: string) => requestNo(number);
