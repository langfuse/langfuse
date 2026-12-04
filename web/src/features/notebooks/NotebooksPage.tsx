import Page from "@/src/components/layouts/Page";
import { ConnectedNotebookTable } from "./ConnectedNotebookTable";

export default function NotebooksPage() {
  return (
    <Page headerProps={{ title: "Notebooks" }}>
      <ConnectedNotebookTable />
    </Page>
  );
}
