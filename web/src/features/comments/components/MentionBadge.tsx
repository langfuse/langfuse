interface MentionBadgeProps {
  userId: string;
  displayName: string;
}

export function MentionBadge({ userId, displayName }: MentionBadgeProps) {
  return (
    <span
      className="inline-flex items-center rounded bg-blue-100 px-1.5 py-0.5 text-sm font-bold text-blue-800 dark:bg-blue-900 dark:text-blue-200"
      data-user-id={userId}
    >
      @{displayName}
    </span>
  );
}
