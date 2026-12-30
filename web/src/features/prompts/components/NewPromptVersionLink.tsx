import Link from "next/link";
import { Plus } from "@langfuse/icons";
import { buttonVariants } from "@/src/components/ui/button";
import { cn } from "@/src/utils/tailwind";

export function NewPromptVersionLink({
  href,
  mobile,
  onOpen,
}: {
  href: string;
  mobile: boolean;
  onOpen: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onOpen}
      onKeyDown={(event) => {
        // cmdk cancels Enter to select a history item instead of following the link.
        if (event.key === "Enter") event.stopPropagation();
      }}
      className={cn(
        buttonVariants({ variant: "secondary" }),
        "shrink-0",
        mobile ? "w-fit" : "h-6 w-6 px-1 lg:h-7 lg:w-fit lg:px-2.5",
      )}
    >
      <Plus size="base" __rawClassName={mobile ? "mr-2" : "lg:mr-2"} />
      <span className={mobile ? "inline" : "sr-only lg:not-sr-only"}>
        New version
      </span>
    </Link>
  );
}
