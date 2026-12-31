import {
  IN_APP_AGENT_PATCH_REPORT_DRAFT_TOOL_NAME,
  IN_APP_AGENT_QUESTIONNAIRE_TOOL_NAME,
} from "@langfuse/shared/in-app-agent";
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
    if (item.type === "report") {
      return `report ${item.report.reportId}`;
    }
    if (item.type === "widget") {
      return `widget ${item.key}`;
    }
    if (item.type === "cancelledTools") {
      return `cancelled ${item.message.id}`;
    }
    return `questionnaire ${item.key}`;
  });
}

describe("buildConversationDisplayItems", () => {
  it("explains a failed action when a settled turn has no answer text", () => {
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
    const transcript = [userMessage, failedAction];
    const settled = buildConversationDisplayItems(transcript, false);

    expect(settled.at(-1)).toMatchObject({
      type: "assistant",
      isFinalAnswer: true,
      message: {
        content: {
          type: "text",
          text: "An action could not be completed. Open the activity details for more information.",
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
    const failedGroup = toolGroupMessage("failed-save", [failedSave]);
    const retryGroup = toolGroupMessage("retried-save", [succeededSave]);

    for (const activity of [
      [failedGroup, retryGroup],
      [toolGroupMessage("save-attempts", [failedSave, succeededSave])],
    ]) {
      const items = buildConversationDisplayItems(
        [userMessage, ...activity],
        false,
      );
      expect(items.at(-1)?.type).toBe("activity");
      expect(items.find((item) => item.type === "activity")).toMatchObject({
        messages: activity,
      });
    }

    const otherFailure = toolGroupMessage("failed-search", [
      { ...failedSave, name: "langfuse_searchDocs" },
    ]);
    expect(
      buildConversationDisplayItems(
        [userMessage, failedGroup, otherFailure, retryGroup],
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
        [userMessage, retryGroup, failedGroup],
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

  it("shows a replaced action after the text that proposed it", () => {
    const cancelledTool = {
      ...searchTool,
      name: "langfuse_createDashboard",
      status: "cancelled" as const,
    };
    const items = buildConversationDisplayItems(
      [
        userMessage,
        toolGroupMessage("search", [searchTool]),
        introMessage,
        toolGroupMessage("replaced", [cancelledTool]),
        { ...userMessage, id: "user-2" },
      ],
      true,
    );

    expect(outline(items)).toEqual([
      "user user-1",
      "activity activity-user-1 [search]",
      "answer assistant-intro",
      "cancelled replaced-cancelled",
      "user user-2",
      "activity activity-user-2 []",
    ]);
  });

  it("deduplicates report links per turn and places them between activity and answer", () => {
    const createReportTool: InAppAgentToolCallContent = {
      type: "tool",
      name: IN_APP_AGENT_PATCH_REPORT_DRAFT_TOOL_NAME,
      status: "succeeded",
      args: JSON.stringify({ title: "Latency investigation" }),
      result: JSON.stringify({
        _meta: {
          "io.modelcontextprotocol/serverInfo": {
            name: "langfuse",
            version: "0.4.0-unstable",
          },
        },
        content: [
          {
            type: "text",
            text: JSON.stringify({
              reportId: "rep-1",
              revision: 1,
              title: "Latency investigation",
              url: "/project/proj-1/reports/rep-1",
            }),
          },
        ],
      }),
    };
    const editReportTool: InAppAgentToolCallContent = {
      type: "tool",
      name: IN_APP_AGENT_PATCH_REPORT_DRAFT_TOOL_NAME,
      status: "succeeded",
      args: JSON.stringify({ reportId: "rep-1", baseRevision: 1 }),
      result: JSON.stringify({
        reportId: "rep-1",
        revision: 2,
        url: "/project/proj-1/reports/rep-1",
      }),
    };
    const failedReportTool: InAppAgentToolCallContent = {
      type: "tool",
      name: IN_APP_AGENT_PATCH_REPORT_DRAFT_TOOL_NAME,
      status: "failed",
      args: JSON.stringify({ title: "Broken report" }),
      error: "Validation failed",
    };

    const items = buildConversationDisplayItems(
      [
        userMessage,
        toolGroupMessage("report-tools", [
          createReportTool,
          editReportTool,
          failedReportTool,
        ]),
        answerMessage,
      ],
      false,
    );

    expect(outline(items)).toEqual([
      "user user-1",
      "activity activity-user-1 [report-tools]",
      "report rep-1",
      "answer assistant-answer",
    ]);
    expect(items[2]).toEqual({
      type: "report",
      key: "activity-user-1-report-rep-1",
      report: {
        reportId: "rep-1",
        title: "Latency investigation",
        url: "/project/proj-1/reports/rep-1",
      },
    });
  });

  it("falls back to args title or generic label and ignores unsafe report urls", () => {
    const legacyCreate: InAppAgentToolCallContent = {
      type: "tool",
      name: IN_APP_AGENT_PATCH_REPORT_DRAFT_TOOL_NAME,
      status: "succeeded",
      args: JSON.stringify({ title: "Legacy report" }),
      result: JSON.stringify({
        reportId: "rep-legacy",
        revision: 1,
        url: "/project/proj-1/reports/rep-legacy",
      }),
    };
    const untitledEdit: InAppAgentToolCallContent = {
      type: "tool",
      name: IN_APP_AGENT_PATCH_REPORT_DRAFT_TOOL_NAME,
      status: "succeeded",
      args: JSON.stringify({ reportId: "rep-edit", baseRevision: 1 }),
      result: JSON.stringify({
        reportId: "rep-edit",
        revision: 2,
        url: "/project/proj-1/reports/rep-edit",
      }),
    };
    const unsafeUrl: InAppAgentToolCallContent = {
      type: "tool",
      name: IN_APP_AGENT_PATCH_REPORT_DRAFT_TOOL_NAME,
      status: "succeeded",
      args: JSON.stringify({ title: "Unsafe" }),
      result: JSON.stringify({
        reportId: "rep-unsafe",
        revision: 1,
        url: "https://evil.example/reports/rep-unsafe",
      }),
    };

    const items = buildConversationDisplayItems(
      [
        userMessage,
        toolGroupMessage("report-tools", [
          legacyCreate,
          untitledEdit,
          unsafeUrl,
        ]),
        answerMessage,
      ],
      false,
    );

    expect(
      items.filter((item) => item.type === "report").map((item) => item.report),
    ).toEqual([
      {
        reportId: "rep-legacy",
        title: "Legacy report",
        url: "/project/proj-1/reports/rep-legacy",
      },
      {
        reportId: "rep-edit",
        title: "Report",
        url: "/project/proj-1/reports/rep-edit",
      },
    ]);
  });
});
