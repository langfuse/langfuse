import { IN_APP_AGENT_QUESTIONNAIRE_TOOL_NAME } from "@langfuse/shared/in-app-agent";
import type { InAppAgentWindowMessage } from "@/src/features/in-app-agent/components/InAppAgentWindow";
import type { InAppAgentToolCallContent } from "@/src/features/in-app-agent/components/utils/utils";
import {
  buildConversationDisplayItems,
  type ConversationDisplayItem,
} from "./buildConversationDisplayItems";

const userMessage: InAppAgentWindowMessage = {
  id: "user-1",
  role: "user",
  content: { type: "text", text: "Set up an evaluator." },
};

const introMessage: InAppAgentWindowMessage = {
  id: "assistant-intro",
  role: "assistant",
  content: { type: "text", text: "A few quick questions before I set it up." },
};

const answerMessage: InAppAgentWindowMessage = {
  id: "assistant-answer",
  role: "assistant",
  content: { type: "text", text: "The evaluator runs on staging." },
};

const searchTool: InAppAgentToolCallContent = {
  type: "tool",
  name: "langfuse_searchDocs",
  status: "succeeded",
  args: "{}",
  result: "[]",
};

const answers = [
  { question: "Which environment?", answer: ["Staging"], skipped: false },
];

function questionnaireTool(
  state: Pick<InAppAgentToolCallContent, "status" | "approval" | "result">,
): InAppAgentToolCallContent {
  return {
    type: "tool",
    name: IN_APP_AGENT_QUESTIONNAIRE_TOOL_NAME,
    args: "{}",
    ...state,
  };
}

function toolGroupMessage(
  id: string,
  tools: InAppAgentToolCallContent[],
): InAppAgentWindowMessage {
  return { id, role: "assistant", content: { type: "toolGroup", tools } };
}

const answeredQuestionnaire = questionnaireTool({
  status: "succeeded",
  result: JSON.stringify({ type: "questionnaireAnswers", answers }),
});

/** The shape of the transcript, without the message payloads. */
function outline(items: ConversationDisplayItem[]) {
  return items.map((item) => {
    if (item.type === "user") {
      return `user ${item.message.id}`;
    }
    if (item.type === "activity") {
      return `activity ${item.key} [${item.messages.map((message) => message.id).join(", ")}]`;
    }
    if (item.type === "assistant") {
      return `${item.isFinalAnswer ? "answer" : "assistant"} ${item.message.id}`;
    }
    return `questionnaire ${item.key}`;
  });
}

describe("buildConversationDisplayItems", () => {
  it("explains a failed action when a settled turn only offers navigation", () => {
    const failedAction = toolGroupMessage("failed-save", [
      {
        type: "tool",
        name: "langfuse_saveDashboardWidget",
        status: "failed",
        args: "{}",
        error:
          "Internal implementation details must stay in the activity drawer",
      },
    ]);
    const redirect: InAppAgentWindowMessage = {
      id: "open-widget",
      role: "assistant",
      content: {
        type: "redirectAction",
        label: "Open widget",
        href: "/project/project-1/widgets/widget-1",
      },
    };
    const transcript = [userMessage, failedAction, redirect];
    const settled = buildConversationDisplayItems(transcript, false);

    expect(settled.at(-1)).toMatchObject({
      type: "assistant",
      isFinalAnswer: true,
      message: {
        content: {
          type: "text",
          text: "An action could not be completed. Open the activity details for more information.",
          redirectAction: redirect.content,
        },
      },
    });
    expect(settled.find((item) => item.type === "activity")).toMatchObject({
      messages: [failedAction],
    });
    expect(buildConversationDisplayItems(transcript, true).at(-1)?.type).toBe(
      "activity",
    );
    expect(
      buildConversationDisplayItems([userMessage, redirect], false).at(-1),
    ).toMatchObject({
      type: "assistant",
      isFinalAnswer: true,
      message: {
        id: "open-widget-no-text-notice",
        content: {
          type: "text",
          text: "No written response was generated. Use the link below to continue.",
          redirectAction: redirect.content,
        },
      },
    });
    expect(
      buildConversationDisplayItems([...transcript, answerMessage], false).at(
        -1,
      ),
    ).toMatchObject({
      message: {
        content: answerMessage.content,
      },
    });
  });

  it("only explains failures whose latest call did not recover", () => {
    const failedSave: InAppAgentToolCallContent = {
      type: "tool",
      name: "langfuse_saveDashboardWidget",
      status: "failed",
      args: "{}",
      error: "Invalid widget configuration",
    };
    const succeededSave: InAppAgentToolCallContent = {
      ...failedSave,
      status: "succeeded",
      error: undefined,
      result: "Widget saved",
    };
    const redirect: InAppAgentWindowMessage = {
      id: "open-widget",
      role: "assistant",
      content: {
        type: "redirectAction",
        label: "Open widget",
        href: "/project/project-1/widgets/widget-1",
      },
    };
    const failedGroup = toolGroupMessage("failed-save", [failedSave]);
    const retryGroup = toolGroupMessage("retried-save", [succeededSave]);

    for (const activity of [
      [failedGroup, retryGroup],
      [toolGroupMessage("save-attempts", [failedSave, succeededSave])],
    ]) {
      const items = buildConversationDisplayItems(
        [userMessage, ...activity, redirect],
        false,
      );
      expect(items.at(-1)).toMatchObject({
        type: "assistant",
        isFinalAnswer: true,
        message: {
          id: "open-widget-no-text-notice",
          content: {
            type: "text",
            text: "No written response was generated. Open the activity details for more information, or use the link below.",
            redirectAction: redirect.content,
          },
        },
      });
      expect(items.find((item) => item.type === "activity")).toMatchObject({
        messages: activity,
      });
    }

    const otherFailure = toolGroupMessage("failed-search", [
      { ...failedSave, name: "langfuse_searchDocs" },
    ]);
    expect(
      buildConversationDisplayItems(
        [userMessage, failedGroup, otherFailure, retryGroup, redirect],
        false,
      ).at(-1),
    ).toMatchObject({
      message: {
        id: "failed-search-failure-notice",
        content: { type: "text" },
      },
    });
    expect(
      buildConversationDisplayItems(
        [userMessage, retryGroup, failedGroup, redirect],
        false,
      ).at(-1),
    ).toMatchObject({
      message: { id: "failed-save-failure-notice", content: { type: "text" } },
    });
  });

  it.each([
    ["pending", { id: "approval-1", status: "pending" }],
    ["submitting", { id: "approval-1", status: "submitting" }],
  ] as const)(
    "ends the turn at a %s questionnaire so its intro is not hidden in the drawer",
    (_, approval) => {
      const items = buildConversationDisplayItems(
        [
          userMessage,
          introMessage,
          toolGroupMessage("assistant-questionnaire", [
            questionnaireTool({ status: "running", approval }),
          ]),
        ],
        true,
      );

      expect(outline(items)).toEqual([
        "user user-1",
        "assistant assistant-intro",
      ]);
    },
  );

  it("places an answered questionnaire between the text around it", () => {
    const items = buildConversationDisplayItems(
      [
        userMessage,
        introMessage,
        toolGroupMessage("assistant-questionnaire", [answeredQuestionnaire]),
        answerMessage,
      ],
      false,
    );

    expect(outline(items)).toEqual([
      "user user-1",
      "assistant assistant-intro",
      "questionnaire assistant-questionnaire-questionnaire-0",
      "answer assistant-answer",
    ]);
    expect(items[2]).toEqual({
      type: "questionnaire",
      key: "assistant-questionnaire-questionnaire-0",
      answers,
    });
  });

  it("splits the tools around a questionnaire into the turns on either side", () => {
    const items = buildConversationDisplayItems(
      [
        userMessage,
        toolGroupMessage("assistant-tools", [
          searchTool,
          answeredQuestionnaire,
          { ...searchTool, name: "langfuse_listEvaluators" },
        ]),
        answerMessage,
      ],
      false,
    );

    expect(outline(items)).toEqual([
      "user user-1",
      "activity activity-user-1 [assistant-tools]",
      "questionnaire assistant-tools-questionnaire-1",
      "activity activity-assistant-tools-questionnaire-1 [assistant-tools-tools-2]",
      "answer assistant-answer",
    ]);
  });

  it("waits in a drawer keyed to the questionnaire until the next turn starts", () => {
    const items = buildConversationDisplayItems(
      [
        userMessage,
        introMessage,
        toolGroupMessage("assistant-questionnaire", [answeredQuestionnaire]),
      ],
      true,
    );

    expect(items.at(-1)).toEqual({
      type: "activity",
      key: "activity-assistant-questionnaire-questionnaire-0",
      messages: [],
      followsUser: true,
      isInProgress: true,
    });
  });

  it("keeps pre-redirect answer visible when trailing empty-text reasoning follows", () => {
    const redirect: InAppAgentWindowMessage = {
      id: "open-traces",
      role: "assistant",
      content: {
        type: "redirectAction",
        label: "Open traces",
        href: "/project/project-1/traces",
      },
    };
    const trailingReasoning: InAppAgentWindowMessage = {
      id: "reasoning-after-redirect",
      role: "assistant",
      content: {
        type: "reasoning",
        text: "The redirect button has been shown and my answer is complete.",
        isStreaming: false,
      },
    };
    const searchGroup = toolGroupMessage("search-1", [searchTool]);

    const items = buildConversationDisplayItems(
      [userMessage, searchGroup, answerMessage, redirect, trailingReasoning],
      false,
    );

    expect(outline(items)).toEqual([
      "user user-1",
      "activity activity-user-1 [search-1, reasoning-after-redirect]",
      "answer assistant-answer",
    ]);
    expect(items.at(-1)).toMatchObject({
      type: "assistant",
      isFinalAnswer: true,
      message: {
        id: "assistant-answer",
        content: {
          type: "text",
          text: "The evaluator runs on staging.",
          redirectAction: redirect.content,
        },
      },
    });
  });

  it("still folds pre-tool text into activity when reasoning and a tool group follow it", () => {
    const trailingReasoning: InAppAgentWindowMessage = {
      id: "reasoning-before-tool",
      role: "assistant",
      content: {
        type: "reasoning",
        text: "Let me look up more details.",
        isStreaming: false,
      },
    };
    const trailingTool = toolGroupMessage("search-after-text", [searchTool]);

    const items = buildConversationDisplayItems(
      [userMessage, introMessage, trailingReasoning, trailingTool],
      false,
    );

    expect(outline(items)).toEqual([
      "user user-1",
      "activity activity-user-1 [assistant-intro, reasoning-before-tool, search-after-text]",
    ]);
  });
});
