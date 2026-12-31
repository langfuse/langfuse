import { runFeedbackCorsMiddleware } from "@/src/features/feedback/server/corsMiddleware";
import { sendToSlack } from "@/src/features/slack/server/slack-webhook";
import { type NextApiRequest, type NextApiResponse } from "next";
import { logger } from "@langfuse/shared/src/server";
import { z } from "zod";

// Long values are cut rather than rejected, so that a page URL with many filters
// does not cost us the feedback.
const boundedString = (maxLength: number) =>
  z.string().transform((value) => value.slice(0, maxLength));

// The request comes from an unauthenticated caller. Only these fields, which
// older clients send, reach Slack.
const legacyFeedbackSchema = z.object({
  type: z.enum(["feedback", "dashboard"]),
  feedback: boundedString(3000),
  url: boundedString(2048),
  user: z
    .object({
      id: boundedString(200).nullish(),
      name: boundedString(200).nullish(),
      email: boundedString(320).nullish(),
    })
    .nullish(),
});

// Legacy endpoint used by older self-hosted Langfuse versions.
export default async function feedbackApiHandler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  await runFeedbackCorsMiddleware(req, res);

  if (req.method !== "POST") {
    res.status(405).json({ status: "Error" });
    return;
  }

  const feedback = legacyFeedbackSchema.safeParse(req.body);
  if (!feedback.success) {
    res.status(400).json({ status: "Error" });
    return;
  }

  try {
    const slackResponse = await sendToSlack(feedback.data);
    if (slackResponse.status === 200) {
      res.status(200).json({ status: "OK" });
    } else {
      logger.error(slackResponse);
      res.status(400).json({ status: "Error" });
    }
  } catch (error) {
    logger.error(error);
    res.status(500).json({ status: "Error" });
  }
}
