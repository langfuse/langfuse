"use client";

import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useMemo,
  useRef,
} from "react";

import {
  type InAppAgentEntryPoint,
  useInAppAiAgent,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";

/** A page's own field for asking, as far as the launchers need to know it. */
type PageAskField = { focus: () => void };

type PageAskFieldContextValue = {
  fieldRef: { current: PageAskField | null };
  registerField: (field: PageAskField | null) => void;
};

const PageAskFieldContext = createContext<PageAskFieldContextValue | null>(
  null,
);

/**
 * Connects a page's own field for asking with the launchers in the app
 * shell. While such a field is mounted the assistant is closed or full page,
 * never docked beside it.
 */
export function InAppAgentPageAskFieldProvider({
  children,
}: PropsWithChildren) {
  const { setFullPageOnly } = useInAppAiAgent();
  const fieldRef = useRef<PageAskField | null>(null);

  const registerField = useCallback(
    (field: PageAskField | null) => {
      fieldRef.current = field;
      setFullPageOnly(field !== null);
    },
    [setFullPageOnly],
  );

  const value = useMemo(() => ({ fieldRef, registerField }), [registerField]);

  return (
    <PageAskFieldContext.Provider value={value}>
      {children}
    </PageAskFieldContext.Provider>
  );
}

/** Registers a page's own field for asking while it is mounted; null when it unmounts. */
export function useRegisterPageAskField() {
  const context = useContext(PageAskFieldContext);

  if (!context) {
    throw new Error(
      "useRegisterPageAskField needs an InAppAgentPageAskFieldProvider",
    );
  }

  return context.registerField;
}

/**
 * How the launchers enter the assistant. Beside a page's own field for
 * asking, outside full page, they put the cursor in that field instead of
 * opening the window, which is not an entry into the assistant.
 */
export function useInAppAgentLauncher() {
  const {
    isAiFeaturesOff,
    layoutMode,
    openAssistant,
    selectConversation,
    setOpen,
  } = useInAppAiAgent();
  const fieldRef = useContext(PageAskFieldContext)?.fieldRef;

  const focusPageAskField = useCallback(() => {
    const field = fieldRef?.current;

    if (!field || isAiFeaturesOff || layoutMode === "full") {
      return false;
    }

    field.focus();
    return true;
  }, [fieldRef, isAiFeaturesOff, layoutMode]);

  const launch = useCallback(
    (source: InAppAgentEntryPoint) => {
      if (!focusPageAskField()) {
        openAssistant(source);
      }
    },
    [focusPageAskField, openAssistant],
  );

  /** Starts a conversation with nothing in it yet. */
  const startNewConversation = useCallback(
    (source: InAppAgentEntryPoint) => {
      selectConversation(null);

      if (focusPageAskField()) {
        setOpen(false);
        return;
      }

      openAssistant(source);
    },
    [focusPageAskField, openAssistant, selectConversation, setOpen],
  );

  return { launch, startNewConversation };
}
