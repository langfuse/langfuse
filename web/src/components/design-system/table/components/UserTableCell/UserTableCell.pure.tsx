import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText.pure";
import { Avatar } from "@/src/components/design-system/Avatar/Avatar.pure";
import { EMPTY_VALUE_PLACEHOLDER } from "@/src/components/design-system/table/constants.pure";

export type UserTableColumnValue = {
  name?: string | null;
  email?: string | null;
  image?: string | null;
  id?: string | null;
};

export function UserTableCell({
  user,
  variant,
  presentation,
  emptyValue,
  avatarSize = "md",
}:
  | {
      variant: "avatar" | "text";
      user: UserTableColumnValue;
      emptyValue?: string;
      avatarSize?: "sm" | "md";
      presentation?: never;
    }
  | {
      variant: "loading";
      presentation: "avatar" | "text";
      user?: never;
      emptyValue?: never;
      avatarSize?: never;
    }) {
  if (variant === "loading") {
    if (presentation === "text") return <SkeletonText length={14} />;

    return (
      <div className="flex w-full min-w-0 items-center space-x-2">
        <div className="bg-skeleton h-7 w-7 shrink-0 rounded-full" />
        <SkeletonText length={14} />
      </div>
    );
  }

  const { name, email, image, id } = user;
  const label = name ?? email ?? id ?? emptyValue ?? EMPTY_VALUE_PLACEHOLDER;
  if (variant === "text") {
    return (
      <span className="block truncate" title={label}>
        {label}
      </span>
    );
  }

  return (
    <div className="flex min-w-0 items-center space-x-2">
      <Avatar
        size={avatarSize}
        src={image ?? undefined}
        displayName={label}
        email={email ?? undefined}
      />
      <span className="truncate" title={email ?? label}>
        {label}
      </span>
    </div>
  );
}
