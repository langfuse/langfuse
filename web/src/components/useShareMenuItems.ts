import { Check, Globe, Link, Share2 } from "@langfuse/icons";

import { type DropdownMenuItemDefinition } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import {
  getShareUrl,
  usePublishObject,
} from "@/src/components/usePublishObject";
import { type OpenPublicShareDialog } from "@/src/features/sharing/components/PublicShareDialogController";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";

/**
 * Publish menu items for a trace or session detail header: Make Public while
 * private, Copy share link + Unshare while public. Make Public asks first,
 * through the `PublicShareDialogController` around the caller; publishing
 * copies the link and confirms in place on the share menu item. While sharing
 * is disabled for the org or instance, a stored public flag grants no access:
 * Make Public is disabled, and a public object offers only Unshare, so members
 * can clear the flag before sharing is turned back on.
 */
export function useShareMenuItems({
  kind,
  projectId,
  objectId,
  isPublic,
  shareUrl,
  timestamp,
  openShareDialog,
}: {
  kind: "trace" | "session";
  projectId: string;
  objectId: string;
  isPublic: boolean;
  shareUrl?: string;
  timestamp?: Date;
  openShareDialog: OpenPublicShareDialog;
}): DropdownMenuItemDefinition[] {
  const publish = usePublishObject({ kind, projectId, objectId, timestamp });
  const capture = usePostHogClientCapture();
  const {
    copy: copyLink,
    copyStatus,
    isCopied,
  } = useCopyToClipboard({ successDuration: 2_000 });

  let disabled: { reason: string } | undefined;
  if (!publish.hasAccess) {
    disabled = { reason: `You don't have permission to share this ${kind}.` };
  } else if (publish.isPending) {
    disabled = { reason: "Updating sharing status." };
  }

  const copyShareLink = async () => {
    try {
      await copyLink(getShareUrl(shareUrl));
    } catch {
      // Clipboard failure is reflected inline on the menu item.
    }
  };

  const toggle = (nextPublic: boolean) => {
    // Clipboard writes must happen inside the click; copy before the request.
    if (nextPublic) {
      copyShareLink();
    }
    publish.toggle(nextPublic).catch(() => undefined);
  };

  if (isPublic) {
    const unshare: DropdownMenuItemDefinition = {
      type: "item",
      id: "unshare",
      title: "Unshare",
      icon: Globe,
      disabled,
      onClick: () => toggle(false),
    };
    if (publish.sharingDisabledReason) return [unshare];
    const isCopyFailed = copyStatus?.kind === "failed";
    let copyLinkTitle = "Copy share link";
    if (isCopied) {
      copyLinkTitle = "Link copied";
    } else if (isCopyFailed) {
      copyLinkTitle = "Couldn't copy link";
    }
    return [
      {
        type: "item",
        id: "copy-share-link",
        title: copyLinkTitle,
        description: isCopyFailed ? "Clipboard unavailable" : undefined,
        icon: isCopied ? Check : Link,
        shouldKeepOpen: true,
        onClick: () => {
          capture("public_share:link_copied", { kind });
          copyShareLink();
        },
      },
      unshare,
    ];
  }

  return [
    {
      type: "item",
      id: "share",
      title: "Make Public",
      icon: Share2,
      disabled: publish.sharingDisabledReason
        ? { reason: publish.sharingDisabledReason }
        : disabled,
      onClick: () => {
        capture("public_share:dialog_open", { kind });
        openShareDialog({ onConfirm: () => toggle(true) });
      },
    },
  ];
}
