import { createContext } from "react";

/** Weight of the line above a table's header row. */
export type TableTopRule = "section" | "hairline";

/**
 * `section` where a table's top line continues a section line beside it, such
 * as the top edge of the filter panel.
 */
export const TableTopRuleContext = createContext<TableTopRule>("hairline");
