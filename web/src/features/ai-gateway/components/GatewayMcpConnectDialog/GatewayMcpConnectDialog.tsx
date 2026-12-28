import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import {
  GatewayMcpConnectPanel,
  type GatewayMcpConnectPanelProps,
} from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/GatewayMcpConnectPanel";

export type GatewayMcpConnectDialogProps = GatewayMcpConnectPanelProps;

export function GatewayMcpConnectDialog(props: GatewayMcpConnectDialogProps) {
  return (
    <Dialog
      title={`Connect to ${props.serverName}`}
      size="md"
      closeLabel="Done"
      noCapture
    >
      <Dialog.Body>
        <GatewayMcpConnectPanel {...props} />
      </Dialog.Body>
    </Dialog>
  );
}
