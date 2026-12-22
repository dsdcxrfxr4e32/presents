/** The project tabs a product can be opened from, so its page can lead back to the same place. */
export const FROM_TABS = { overview: "", board: "/board", presentations: "/presentations", quotes: "/quotes", boq: "/boq", tracking: "/tracking", archive: "/archive" } as const;
export type FromTab = keyof typeof FROM_TABS;

/** A product's page, remembering the project (and tab) it was opened from. */
export const productHref = (cardId: string, projectId?: string | null, tab: FromTab = "overview") =>
  projectId ? `/app/library/${cardId}?from=${projectId}${tab === "overview" ? "" : `&at=${tab}`}` : `/app/library/${cardId}`;
