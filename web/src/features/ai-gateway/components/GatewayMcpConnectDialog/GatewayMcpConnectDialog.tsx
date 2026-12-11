import { Plug } from "@langfuse/icons";

import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import {
  GatewayMcpConnectPanel,
  type GatewayMcpConnectPanelProps,
} from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/GatewayMcpConnectPanel";

export type GatewayMcpConnectDialogProps = Omit<
  GatewayMcpConnectPanelProps,
  "showFooterNote"
>;

export function GatewayMcpConnectDialog(props: GatewayMcpConnectDialogProps) {
  return (
    <Dialog
      title={`Connect to ${props.serverName}`}
      icon={Plug}
      size="md"
      closeLabel="Done"
      footerHint="Calls are traced in Langfuse and count against your budget."
      noCapture
    >
      <Dialog.Body>
        <GatewayMcpConnectPanel {...props} showFooterNote={false} />
      </Dialog.Body>
    </Dialog>
  );
}
