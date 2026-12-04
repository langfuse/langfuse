# Bug: the topics embedding picker offers models a connection cannot serve

In the topics setup flow (`web/src/features/topics`), the embedding model picker:

- lists each connection's built-in chat models (for example `gpt-4o` or Claude models) as embedding candidates;
- lists Anthropic and TypeSafe connections, which have no embeddings API;
- offers, and preselects, OpenAI's `text-embedding-3-*` defaults on every OpenAI-adapter connection, including connections pointed at OpenAI-compatible hosts such as DeepSeek or a gateway, and on Azure, where users name their own deployments;
- in the setup dialog, offers the previously saved embedding model under every connection instead of only under the connection it was saved with. The settings dialog already scopes it.

Expected:

- A connection's embedding candidates are its own custom models, whatever their names, plus built-in embedding defaults only where the connection can serve them. OpenAI defaults apply only when the connection has no base URL, or its host is `api.openai.com` or one of its data-residency subdomains such as `eu.api.openai.com`. Google AI Studio and Vertex keep their current defaults. Azure and OpenAI-compatible hosts get no defaults.
- Anthropic and TypeSafe connections do not appear in the embedding picker at all.
- A connection with nothing to offer is left out instead of showing as an empty group.
- Chat model pickers are unchanged.

Other code depends on these shapes, so keep them:

- `TopicSetupConnection` gains `baseURL: string | null`, filled from the connection's base URL.
- `topicProviderGroups(connections, kind, saved?)` takes the saved model as `{ provider: string; model: string } | null` and offers it only under the connection whose `provider` matches.

Fix it and add a regression test.
