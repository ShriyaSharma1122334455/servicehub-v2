// ── Amazon SQS connection ─────────────────────────────────────────────────
// QUEUE_URL     the queue's URL. Unset = no SQS: the worker hands messages
//               straight to the handlers ("inline" mode), so local
//               development and tests work without a queue.
// AWS_REGION    e.g. us-east-1.
// SQS_ENDPOINT  only for a local SQS look-alike (ElasticMQ in Docker Compose).
//               On AWS leave it unset and the SDK finds the real endpoint.
//
// Credentials: on EC2 the SDK picks up the server's IAM role by itself, so no
// keys are configured anywhere. Locally ElasticMQ accepts any dummy keys.
import {
  SQSClient,
  SendMessageBatchCommand,
  ReceiveMessageCommand,
  DeleteMessageCommand,
} from '@aws-sdk/client-sqs';

export const queueUrl = () => process.env.QUEUE_URL?.trim() || null;

let _client = null;
export function sqsClient() {
  if (!_client) {
    _client = new SQSClient({
      region:   process.env.AWS_REGION || 'us-east-1',
      endpoint: process.env.SQS_ENDPOINT || undefined,
    });
  }
  return _client;
}

// Send up to 10 messages in one request (SQS's batch limit).
// Returns which outbox ids were accepted and which were not.
export async function sendBatch(messages, { client = sqsClient(), url = queueUrl() } = {}) {
  const out = await client.send(new SendMessageBatchCommand({
    QueueUrl: url,
    Entries: messages.map((m) => ({
      Id:          String(m.id),
      MessageBody: JSON.stringify(m),
      MessageAttributes: { topic: { DataType: 'String', StringValue: m.topic } },
    })),
  }));
  return {
    sent:   (out.Successful ?? []).map((e) => Number(e.Id)),
    failed: (out.Failed ?? []).map((e) => ({ id: Number(e.Id), error: `${e.Code}: ${e.Message}` })),
  };
}

// Long polling: wait up to `waitSeconds` for messages instead of returning
// empty at once. Far fewer requests (and costs) than asking every second.
export async function receive({ client = sqsClient(), url = queueUrl(), waitSeconds = 20, signal } = {}) {
  const out = await client.send(new ReceiveMessageCommand({
    QueueUrl:                    url,
    MaxNumberOfMessages:         10,
    WaitTimeSeconds:             waitSeconds,
    MessageSystemAttributeNames: ['ApproximateReceiveCount'],
  }), { abortSignal: signal });
  return out.Messages ?? [];
}

export async function remove(receiptHandle, { client = sqsClient(), url = queueUrl() } = {}) {
  await client.send(new DeleteMessageCommand({ QueueUrl: url, ReceiptHandle: receiptHandle }));
}
