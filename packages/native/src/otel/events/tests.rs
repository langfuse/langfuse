use super::super::value::{json, MAX_DEPTH};
use super::super::value_properties::ordinary_json;
use super::build::AI_GATEWAY_SERVICE_NAME;
use super::*;
use crate::otel::input::Span;
use proptest::prelude::*;

#[test]
fn skips_ignored_envelope_values_without_materializing_them() {
    for ignored in [
        format!("{}null{}", "[".repeat(200), "]".repeat(200)),
        r#""\ud800""#.to_owned(),
        "1e309".to_owned(),
    ] {
        let input = format!(
            r#"[{{"ignored":{ignored},"resource":{{"ignored":{ignored}}},
              "scopeSpans":[{{"ignored":{ignored},"spans":[{{
                "traceId":"trace","spanId":"span","name":"kept",
                "ignored":{ignored},"status":{{"ignored":{ignored}}},
                "events":[{{"name":"gen_ai.user.message","ignored":{ignored},
                  "attributes":[{{"key":"content","value":{{"stringValue":"hello"}}}}]}}]
            }}]}}]}}]"#,
        );
        let events = process_to_events(input.as_bytes(), &EventBuildConfig::default()).unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].name, "kept");
        assert_eq!(events[0].level, "DEFAULT");
        assert_eq!(
            events[0].input,
            Some(json!([{"role":"user", "content":"hello"}]))
        );
        assert_eq!(events[0].metadata["resourceAttributes"], json!({}));
    }
    assert!(process_to_events(br#"[{"ignored":[1,]}]"#, &EventBuildConfig::default()).is_err());

    // A materialized field can be skipped while its resource and following resource remain
    // processable.
    let nested = "[".repeat(MAX_DEPTH) + "null" + &"]".repeat(MAX_DEPTH);
    let input = format!(
        r#"[{{"scopeSpans":[{{"spans":[{{"traceId":"t","spanId":"deep","attributes":{nested}}}]}}]}},{{"scopeSpans":[{{"spans":[{{"traceId":"t","spanId":"kept"}}]}}]}}]"#
    );
    let events = process_to_events(input.as_bytes(), &EventBuildConfig::default()).unwrap();
    assert_eq!(
        events
            .iter()
            .map(|event| event.span_id.as_str())
            .collect::<Vec<_>>(),
        ["deep", "kept"]
    );
}

#[test]
fn ignores_unrepresentable_scalars_only_at_container_boundaries() {
    for scalar in [r#""\ud800""#, r#""\udfff""#, "1e309"] {
        let input = format!(
            r#"[{{"scopeSpans":[{{"spans":[{{"traceId":"t","spanId":"first"}}]}}]}},
            {scalar},{{"resource":{scalar},"scopeSpans":[{scalar},{{"spans":[{scalar},
            {{"traceId":"t","spanId":"second","status":{scalar},"events":{scalar},
              "attributes":[{{"key":"langfuse.observation.input","value":{{"stringValue":"\ud800"}}}}]}}
        ]}}]}}]"#
        );
        let events = process_to_events(input.as_bytes(), &EventBuildConfig::default()).unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].span_id, "first");
        assert_eq!(events[1].span_id, "second");
        assert_eq!(
            events[1].input.as_ref().unwrap().to_json_string(),
            r#""\ud800""#
        );
    }
}

#[test]
fn keeps_duplicate_fields_and_ignores_non_otlp_names() {
    // The array keeps the one object with a supported field; explicit null fields remain present.
    let spans: crate::otel::input::Array<Span> =
        serde_json::from_str(r#"[null,false,0,[],{},{"ignored":0},{"spanId":null}]"#).unwrap();
    assert_eq!(spans.0.len(), 1);

    let span = r#"{"traceId":"trace","spanId":"old","spanId":"kept","span_id":"alias"}"#;
    let scopes = format!(r#"[null,{{"spans":[false,[],{span}]}}]"#);
    for (fields, count) in [
        (format!(r#""scopeSpans":[],"scopeSpans":{scopes}"#), 1),
        (format!(r#""scopeSpans":null,"scope_spans":{scopes}"#), 0),
        (format!(r#""scopeSpans":[],"scope_spans":{scopes}"#), 0),
        (format!(r#""scopeSpans":{scopes},"scopeSpans":false"#), 0),
        (
            format!(r#""scopeSpans":[{{"spans":[{span}]}}]"#)
                .replace(r#""spanId":"kept""#, r#""spanId":null"#),
            0,
        ),
    ] {
        let input = format!("[null,1,[],{{{fields}}}]");
        let events = process_to_events(input.as_bytes(), &EventBuildConfig::default()).unwrap();
        assert_eq!(events.len(), count, "{input}");
        if let Some(event) = events.first() {
            assert_eq!(event.span_id, "kept");
        }
    }

    let snake_only_ids = r#"[{"scopeSpans":[{"spans":[{"trace_id":"trace","span_id":"span"}]}]}]"#;
    assert!(
        process_to_events(snake_only_ids.as_bytes(), &EventBuildConfig::default())
            .unwrap()
            .is_empty()
    );

    let snake_only_fields = r#"[{"scopeSpans":[{"spans":[{
        "traceId":"trace","spanId":"span",
        "parent_span_id":"parent",
        "start_time_unix_nano":"1000000000",
        "end_time_unix_nano":"2000000000"
    }]}]}]"#;
    let events =
        process_to_events(snake_only_fields.as_bytes(), &EventBuildConfig::default()).unwrap();
    assert_eq!(events.len(), 1);
    assert!(events[0].parent_span_id.is_none());
    assert_eq!(events[0].start_time, "1970-01-01T00:00:00.000Z");
    assert_eq!(events[0].end_time, "1970-01-01T00:00:00.000Z");
}

#[test]
fn preserves_empty_string_span_ids_but_skips_missing_or_invalid_ids() {
    let input = json!([{"scopeSpans": [{"spans": [
        {"traceId": "trace", "spanId": ""},
        {"traceId": "trace"},
        {"traceId": "trace", "spanId": null},
        {"traceId": "trace", "spanId": false},
        {"traceId": "", "spanId": "empty-trace"},
        {"traceId": "trace", "spanId": "kept"}
    ]}]}]);
    let events = process_json(&input, &EventBuildConfig::default()).unwrap();
    assert_eq!(
        events
            .iter()
            .map(|event| event.span_id.as_str())
            .collect::<Vec<_>>(),
        ["", "kept"]
    );
}

fn process_json(value: &Value, config: &EventBuildConfig) -> Result<Vec<OwnedEvent>, String> {
    process_to_events(&serde_json::to_vec(value).unwrap(), config)
}

fn string_attribute(key: &str, value: &str) -> Value {
    json!({"key": key, "value": {"stringValue": value}})
}

fn metadata_event(
    attributes: Vec<Value>,
    sdk_name: &str,
    scope_name: &str,
    scope_version: &str,
    telemetry_sdk_language: Option<&str>,
) -> OwnedEvent {
    let resource_attributes = telemetry_sdk_language
        .map(|language| vec![string_attribute("telemetry.sdk.language", language)])
        .unwrap_or_default();
    let input = json!([{
        "resource": {"attributes": resource_attributes},
        "scopeSpans": [{
            "scope": {"name": scope_name, "version": scope_version},
            "spans": [{
                "traceId": "trace",
                "spanId": "span",
                "name": "chat",
                "startTimeUnixNano": "1000000000",
                "endTimeUnixNano": "2000000000",
                "attributes": attributes
            }]
        }]
    }]);
    process_json(
        &input,
        &EventBuildConfig {
            ingestion_sdk_name: sdk_name.to_owned(),
            ..Default::default()
        },
    )
    .unwrap()
    .into_iter()
    .next()
    .unwrap()
}

#[test]
fn skill_resources_survive_metadata_tool_definitions() {
    let command = "cat /skills/alpha/SKILL.md";
    for input in [json!(command), json!({"cmd": command})] {
        for tools in [json!([]), json!([{"name": "weather"}])] {
            let event = metadata_event(
                vec![
                    string_attribute("langfuse.observation.type", "tool"),
                    string_attribute("gen_ai.tool.name", "exec_command"),
                    string_attribute(
                        "langfuse.observation.skills_available",
                        r#"[{"name":"alpha"}]"#,
                    ),
                    string_attribute("langfuse.observation.input", &input.to_json_string()),
                    string_attribute("langfuse.observation.output", "done"),
                    string_attribute(
                        "langfuse.observation.metadata",
                        &json!({
                            "resourceAttributes": {"service.name": "codex"}, "tools": tools
                        })
                        .to_json_string(),
                    ),
                ],
                "test",
                "otel.scope",
                "1",
                None,
            );
            let resources = event
                .skills_resource_loaded
                .iter()
                .map(|resource| (resource.skill_name.as_str(), resource.file_path.as_str()))
                .collect::<Vec<_>>();
            assert_eq!(resources, [("alpha", "SKILL.md")], "{input:?}, {tools:?}");
        }
    }
}

#[test]
fn claude_managed_agent_lifecycle_respects_provider_priority() {
    for (span_name, operation, explicit_type, expected_type, expected_name, skip_usage) in [
        (
            "anthropic.sessions.create",
            None,
            None,
            "SPAN",
            "anthropic.sessions.create",
            true,
        ),
        (
            "anthropic.messages.create",
            Some("chat"),
            None,
            "SPAN",
            "anthropic.messages.create",
            true,
        ),
        (
            "anthropic.model_request",
            Some("chat"),
            None,
            "GENERATION",
            "anthropic.model_request",
            false,
        ),
        (
            "anthropic.sessions.create",
            None,
            Some("generation"),
            "GENERATION",
            "anthropic.sessions.create",
            false,
        ),
        (
            "anthropic.session.turn",
            Some("invoke_agent"),
            None,
            "AGENT",
            "Researcher",
            true,
        ),
    ] {
        let mut attributes = vec![
            string_attribute("anthropic.session.id", "session"),
            string_attribute("gen_ai.conversation.id", "thread"),
            string_attribute("gen_ai.agent.name", "Researcher"),
            string_attribute("gen_ai.request.model", "claude"),
            json!({"key": "gen_ai.usage.input_tokens", "value": {"intValue": 4}}),
            json!({"key": "gen_ai.usage.cost", "value": {"doubleValue": 0.5}}),
        ];
        for (key, value) in [
            ("gen_ai.operation.name", operation),
            ("langfuse.observation.type", explicit_type),
        ] {
            if let Some(value) = value {
                attributes.push(string_attribute(key, value));
            }
        }
        let input = json!([{"scopeSpans": [{
            "scope": {"name": "com.anthropic.claude-platform"},
            "spans": [{"traceId": "trace", "spanId": "span", "name": span_name, "attributes": attributes}]
        }]}]);
        let event = process_json(&input, &EventBuildConfig::default())
            .unwrap()
            .remove(0);
        assert_eq!(
            event.event_type, expected_type,
            "{span_name}, {explicit_type:?}"
        );
        assert_eq!(event.name, expected_name);
        assert_eq!(event.session_id.as_deref(), Some("session"));
        assert_eq!(
            event.provided_model_name.as_deref(),
            (!skip_usage).then_some("claude")
        );
        assert_eq!(
            event.provided_usage_details.get("input"),
            (!skip_usage).then_some(&json!(4))
        );
        assert_eq!(
            event.provided_cost_details.get("total"),
            (!skip_usage).then_some(&json!(0.5))
        );
        if skip_usage {
            assert!(event.provided_usage_details.is_empty());
            assert!(event.provided_cost_details.is_empty());
        }
    }
}

#[test]
fn ai_sdk_text_wrappers_do_not_repeat_model_call_usage() {
    for (parent_op, child_op) in [
        ("ai.generateText", "ai.generateText.doGenerate"),
        ("ai.streamText", "ai.streamText.doStream"),
    ] {
        let span = |id: &str, parent: Option<&str>, operation: &str, extra: Vec<Value>| {
            let mut attributes = vec![
                string_attribute("ai.operationId", operation),
                string_attribute("operation.name", &format!("{operation} test-function")),
                string_attribute("ai.model.id", "test-model"),
            ];
            attributes.extend(extra);
            json!({"traceId": "trace", "spanId": id, "parentSpanId": parent,
                "name": operation, "attributes": attributes})
        };
        let cached = || vec![json!({"key":"ai.usage.cachedInputTokens","value":{"intValue":12}})];
        let model_usage = || {
            let mut usage = cached();
            usage.extend([
                json!({"key":"gen_ai.usage.input_tokens","value":{"intValue":50}}),
                json!({"key":"gen_ai.usage.output_tokens","value":{"intValue":20}}),
            ]);
            usage
        };
        let mut explicit = cached();
        explicit.extend([
            string_attribute("langfuse.observation.usage_details", r#"{"input":77}"#),
            string_attribute("langfuse.observation.cost_details", r#"{"total":0.5}"#),
        ]);
        let input = json!([{"scopeSpans": [
            {"scope":{"name":"ai"},"spans":[
                span("2", Some("1"), child_op, model_usage()),
                span("1", None, parent_op, cached()),
                span("3", Some("1"), parent_op, cached()),
                span("4", Some("3"), child_op, model_usage()),
                span("5", None, parent_op, explicit),
                span("6", None, child_op, model_usage()),
            ]},
            {"scope":{"name":"other"},"spans":[
                span("7", None, parent_op, vec![
                    json!({"key":"gen_ai.usage.input_tokens","value":{"intValue":8}})
                ])
            ]},
        ]}]);
        let events = process_json(&input, &EventBuildConfig::default()).unwrap();
        assert_eq!(events.len(), 7);
        let lookup = json!({
            "model": {"id": "model"},
            "pricingTiers": [{"id": "default", "name": "Default", "isDefault": true,
                "prices": [{"usageType": "input_cached_tokens", "price": "0.25"}]}]
        });
        let mut regexes = crate::otel_enrichment::PricingRegexCache::default();
        let child_usage = json!({"input":38,"output":20,"input_cached_tokens":12});
        for (id, usage) in [
            ("1", json!({})),
            ("2", child_usage.clone()),
            ("3", json!({})),
            ("4", child_usage.clone()),
            ("5", json!({"input":77})),
            ("6", child_usage.clone()),
            ("7", json!({"input":8})),
        ] {
            let event = events.iter().find(|event| event.span_id == id).unwrap();
            assert_eq!(event.provided_model_name.as_deref(), Some("test-model"));
            let enriched = crate::otel_enrichment::enrich(event, &lookup, &mut regexes);
            assert_eq!(
                json!(enriched.cost_details),
                match id {
                    "2" | "4" | "6" => json!({"input_cached_tokens":3,"total":3}),
                    "5" => json!({"total":0.5}),
                    _ => json!({}),
                },
                "{parent_op} {id}"
            );
            assert_eq!(
                json!(event.provided_usage_details),
                usage,
                "{parent_op} {id}"
            );
            assert_eq!(
                json!(event.provided_cost_details),
                if id == "5" {
                    json!({"total":0.5})
                } else {
                    json!({})
                }
            );
        }
        assert_eq!(
            events
                .iter()
                .find(|event| event.span_id == "4")
                .unwrap()
                .parent_span_id
                .as_deref(),
            Some("3")
        );
    }
}

#[test]
fn python_sdk_override_precedes_explicit_type_only_for_legacy_span() {
    for (version, language, explicit_type, expected) in [
        ("3.3.99", "python", "span", "GENERATION"),
        ("3.4.0", "python", "span", "SPAN"),
        ("3.3.0", "javascript", "span", "SPAN"),
        ("3.3.0", "python", "tool", "TOOL"),
    ] {
        let event = metadata_event(
            vec![
                string_attribute("langfuse.observation.type", explicit_type),
                string_attribute("langfuse.observation.model.name", ""),
            ],
            language,
            "langfuse-sdk",
            version,
            Some(language),
        );
        assert_eq!(
            event.event_type, expected,
            "{version}, {language}, {explicit_type}"
        );
    }
}

#[test]
fn builds_owned_events_with_project_and_resource_fields() {
    let input = json!([{
        "resource": {"attributes": [{"key":"service.name","value":{"stringValue":"svc"}}]},
        "scopeSpans": [{"scope":{"name":"ai","version":"1"},"spans":[{
            "traceId":"trace","spanId":"span","name":"chat",
            "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
            "attributes":[
                {"key":"gen_ai.operation.name","value":{"stringValue":"chat"}},
                {"key":"ai.prompt.messages","value":{"arrayValue":{"values":[]}}}
            ]
        }]}]
    }]);
    let events = process_json(
        &input,
        &EventBuildConfig {
            project_id: "p".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].project_id, "p");
    assert_eq!(events[0].service_name.as_deref(), Some("svc"));
}

#[test]
fn preserves_an_explicitly_empty_scope_name() {
    let event = metadata_event(vec![], "sdk", "", "1", None);
    assert_eq!(event.scope_name.as_deref(), Some(""));
}

#[test]
fn trusted_gateway_attribution_uses_caller_key_and_scope_version() {
    let input = json!([{
        "resource": {"attributes": [
            {"key":"service.name","value":{"stringValue":"provider"}},
            {"key":"service.version","value":{"stringValue":"provider-v1"}}
        ]},
        "scopeSpans": [{"scope":{"name":"gateway","version":"gateway-v2"},"spans":[{
            "traceId":"trace","spanId":"span","name":"chat",
            "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
            "attributes":[{"key":"langfuse.observation.metadata.langfuse.gateway.api_key.id",
                "value":{"stringValue":"caller-key"}}]
        }]}]
    }]);
    let events = process_json(
        &input,
        &EventBuildConfig {
            ingestion_api_key: "gateway:grant".into(),
            ..Default::default()
        },
    )
    .unwrap();

    assert_eq!(events.len(), 1);
    assert_eq!(events[0].ingestion_api_key, "caller-key");
    assert_eq!(
        events[0].service_name.as_deref(),
        Some(AI_GATEWAY_SERVICE_NAME)
    );
    assert_eq!(events[0].service_version.as_deref(), Some("gateway-v2"));
}

#[test]
fn missing_gateway_caller_key_skips_only_that_span() {
    let input = json!([{
        "resource": {"attributes": []},
        "scopeSpans": [{"scope":{"name":"gateway","version":"1"},"spans":[
            {"traceId":"trace","spanId":"missing","name":"chat",
             "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
             "attributes":[]},
            {"traceId":"trace","spanId":"kept","name":"chat",
             "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
             "attributes":[{"key":"langfuse.observation.metadata.langfuse.gateway.api_key.id",
                 "value":{"stringValue":"caller-key"}}]}
        ]}]
    }]);
    let events = process_json(
        &input,
        &EventBuildConfig {
            ingestion_api_key: "gateway:grant".into(),
            ..Default::default()
        },
    )
    .unwrap();

    assert_eq!(events.len(), 1);
    assert_eq!(events[0].span_id, "kept");
}

#[test]
fn ordinary_auth_clears_a_spoofed_gateway_service() {
    let input = json!([{
        "resource": {"attributes": [
            {"key":"service.name","value":{"stringValue":AI_GATEWAY_SERVICE_NAME}},
            {"key":"service.version","value":{"stringValue":"spoofed"}}
        ]},
        "scopeSpans": [{"scope":{"name":"ordinary","version":"1"},"spans":[{
            "traceId":"trace","spanId":"span","name":"chat",
            "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
            "attributes":[]
        }]}]
    }]);
    let events = process_json(
        &input,
        &EventBuildConfig {
            ingestion_api_key: "project-key".into(),
            ..Default::default()
        },
    )
    .unwrap();

    assert_eq!(events.len(), 1);
    assert_eq!(events[0].service_name, None);
    assert_eq!(events[0].service_version, None);
}

#[test]
fn gateway_calculated_cost_keeps_cost_details_and_clears_provided_cost_details() {
    let context = crate::otel::StorageContext {
        blob_storage_file_path: "otel/raw.json".into(),
        created_at: "2026-01-01T00:00:00.000Z".into(),
        updated_at: "2026-01-01T00:00:00.000Z".into(),
        event_ts: "2026-01-01T00:00:00.000Z".into(),
    };
    let ingest = |ingestion_api_key: &str, metadata: serde_json::Value| {
        let input = json!([{
            "resource": {"attributes": [{"key":"service.name","value":{"stringValue":AI_GATEWAY_SERVICE_NAME}}]},
            "scopeSpans": [{"scope":{"name":"langfuse-ai-gateway","version":"1.0.0"},"spans":[{
                "traceId":"trace","spanId":"span","name":"chat",
                "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
                "attributes":[
                    {"key":"langfuse.observation.cost_details","value":{"stringValue":r#"{"input":0.1,"total":0.1}"#}},
                    {"key":"langfuse.observation.metadata","value":{"stringValue":metadata.to_string()}}
                ]
            }]}]
        }]);
        let event = process_json(
            &input,
            &EventBuildConfig {
                ingestion_api_key: ingestion_api_key.into(),
                ..Default::default()
            },
        )
        .unwrap()
        .pop()
        .unwrap();
        let enrichment = crate::otel_enrichment::enrich(
            &event,
            &Value::Null,
            &mut crate::otel_enrichment::PricingRegexCache::default(),
        );
        event.into_storage(enrichment, &context)
    };

    for (key, meta, expects_cleared) in [
        (
            "gateway:grant",
            serde_json::json!({"langfuse.gateway.api_key.id": "k", "langfuse.gateway.cost.source": "calculated"}),
            true,
        ),
        (
            "gateway:grant",
            serde_json::json!({"langfuse.gateway.api_key.id": "k"}),
            false,
        ),
        (
            "project-key",
            serde_json::json!({"langfuse.gateway.cost.source": "calculated"}),
            false,
        ),
    ] {
        let row = ingest(key, meta);
        assert_eq!(row.cost_details["total"], serde_json::json!(0.1));
        assert_eq!(row.provided_cost_details.is_empty(), expects_cleared);
    }
}

#[test]
fn preserves_legacy_metadata_nesting_and_environment_normalization() {
    let input = json!([{
        "resource": {"attributes": [{"key":"deployment.environment","value":{"stringValue":"Langfuse-Prod"}}]},
        "scopeSpans": [{"scope":{"name":"otel.scope","version":"1","schemaUrl":"schema"},"spans":[{
            "traceId":"trace","spanId":"span","name":"chat",
            "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
            "attributes":[{"key":"custom","value":{"stringValue":"value"}}]
        }]}]
    }]);
    let events = process_json(
        &input,
        &EventBuildConfig {
            project_id: "p".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(events[0].environment, "prod");
    assert_eq!(events[0].metadata["attributes"]["custom"], json!("value"));
    assert_eq!(events[0].metadata.get("custom"), None);
    assert_eq!(events[0].metadata["scope"]["schemaUrl"], json!("schema"));
    assert_eq!(
        events[0].metadata["scope"]["attributes"]["custom"],
        Value::Null
    );
}

#[test]
fn non_string_environment_uses_default_and_ingestion_cannot_bookmark() {
    let input = json!([{
        "resource": {"attributes": [{"key":"deployment.environment","value":{"stringValue":"prod"}}]},
        "scopeSpans": [{"scope":{"name":"otel.scope"},"spans":[{
            "traceId":"trace","spanId":"span","name":"chat",
            "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
            "attributes":[
                {"key":"langfuse.environment","value":{"intValue":"42"}},
                {"key":"langfuse.trace.bookmarked","value":{"boolValue":true}}
            ]
        }]}]
    }]);
    let events = process_json(&input, &EventBuildConfig::default()).unwrap();
    assert_eq!(events[0].environment, "default");
    assert!(!events[0].bookmarked);
}

#[test]
fn prompt_lookup_preserves_raw_name_truthiness_and_alias_precedence() {
    for (name, stored, lookup) in [
        (json!({"boolValue": false}), "false", None),
        (json!({"stringValue": ""}), "", None),
        (json!({"intValue": "0"}), "0", None),
        (json!({"stringValue": "false"}), "false", Some(4.0)),
        (json!({"stringValue": "0"}), "0", Some(4.0)),
    ] {
        let input = json!([{
            "resource": {"attributes": []},
            "scopeSpans": [{"scope":{"name":"otel.scope"},"spans":[{
                "traceId":"trace","spanId":"span","name":"chat",
                "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
                "attributes":[
                    {"key":"langfuse.observation.type","value":{"stringValue":"generation"}},
                    {"key":"langfuse.observation.prompt.name","value":name},
                    {"key":"langfuse.prompt.name","value":{"stringValue":"alias"}},
                    {"key":"langfuse.prompt.version","value":{"intValue":"4"}}
                ]
            }]}]
        }]);
        let events = process_json(&input, &EventBuildConfig::default()).unwrap();
        assert_eq!(events[0].prompt_name.as_deref(), Some(stored));
        assert_eq!(events[0].prompt_version, Some(4));
        assert_eq!(events[0].prompt_version_lookup, lookup, "{name:?}");
    }
}

#[test]
fn recovers_internal_environment_from_failed_openrouter_request() {
    for (raw_env, expected) in [
        ("langfuse-llm-as-a-judge", "llm-as-a-judge"),
        ("langfuse-topics-internal", "topics-internal"),
    ] {
        let input = json!([{
            "resource": {"attributes": [
                {"key":"service.name","value":{"stringValue":"openrouter"}}
            ]},
            "scopeSpans": [{"scope":{"name":"otel.scope"},"spans":[{
                "traceId":"trace","spanId":"span","name":"chat",
                "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
                "attributes":[
                    {"key":"openrouter.source","value":{"stringValue":"openrouter"}},
                    {"key":"gen_ai.completion","value":{"stringValue": format!("{{\"completion\":null,\"rawRequest\":{{\"trace\":{{\"environment\":\"{raw_env}\"}}}}}}")}}
                ]
        }]}]
        }]);
        let events = process_json(&input, &EventBuildConfig::default()).unwrap();
        assert_eq!(events[0].environment, expected, "{raw_env}");
    }
}

#[test]
fn strips_public_langfuse_topics_internal_without_touching_customer_topics() {
    for (input_env, internal, expected) in [
        ("langfuse-topics-internal", false, "topics-internal"),
        ("langfuselangfuse-topics-internal", false, "topics-internal"),
        ("topics", false, "topics"),
        ("langfuse-topics-internal", true, "langfuse-topics-internal"),
    ] {
        let input = json!([{
            "scopeSpans": [{"scope":{"name":"otel.scope"},"spans":[{
                "traceId":"trace","spanId":"span","name":"chat",
                "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
                "attributes":[
                    {"key":"langfuse.environment","value":{"stringValue": input_env}}
                ]
            }]}]
        }]);
        let config = EventBuildConfig {
            is_langfuse_internal: internal,
            ..EventBuildConfig::default()
        };
        let events = process_json(&input, &config).unwrap();
        assert_eq!(events[0].environment, expected, "{input_env} ({internal})");
    }
}

#[test]
fn only_numeric_otlp_status_code_two_sets_error_level() {
    for (code, expected) in [
        (json!(2), "ERROR"),
        (json!("2"), "DEFAULT"),
        (json!("ERROR"), "DEFAULT"),
    ] {
        let input = json!([{
            "resource": {"attributes": []},
            "scopeSpans": [{"scope":{"name":"otel.scope"},"spans":[{
                "traceId":"trace","spanId":"span","name":"chat",
                "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
                "status":{"code": code}, "attributes": []
            }]}]
        }]);
        let events = process_json(&input, &EventBuildConfig::default()).unwrap();
        assert_eq!(events[0].level, expected);
    }
}

#[test]
fn resolves_user_identity_from_resource_and_span_values() {
    let identity_event = |span_attributes: Vec<Value>, resource_attributes: Vec<Value>| {
        let input = json!([{
            "resource": {"attributes": resource_attributes},
            "scopeSpans": [{"scope":{"name":"otel.scope"},"spans":[{
                "traceId":"trace","spanId":"span","name":"chat",
                "startTimeUnixNano":"1000000000","endTimeUnixNano":"2000000000",
                "attributes": span_attributes
            }]}]
        }]);
        process_json(&input, &EventBuildConfig::default())
            .unwrap()
            .into_iter()
            .next()
            .unwrap()
    };
    for (span, resource, expected) in [
        (
            vec![string_attribute("user.id", "span-id")],
            vec![string_attribute("user.id", "resource-id")],
            Some("span-id"),
        ),
        (
            vec![string_attribute("user.name", "span-name")],
            vec![string_attribute("langfuse.user.id", "resource-id")],
            Some("resource-id"),
        ),
        (
            vec![string_attribute("user.name", "span-name")],
            vec![string_attribute("user.name", "resource-name")],
            Some("span-name"),
        ),
        (
            Vec::new(),
            vec![string_attribute("user.name", "resource-name")],
            Some("resource-name"),
        ),
    ] {
        assert_eq!(identity_event(span, resource).user_id.as_deref(), expected);
    }
    let encoded = metadata_event(
        vec![string_attribute(
            "langfuse.observation.metadata.langfuse_user_id",
            "\"metadata-id\"",
        )],
        "python",
        "langfuse-sdk",
        "5.0.0",
        None,
    );
    assert_eq!(encoded.user_id.as_deref(), Some("metadata-id"));
}

#[test]
fn decodes_per_key_metadata_only_for_structured_langfuse_sdk_majors() {
    let cases = [
        ("Python 4", "python", "langfuse-sdk", "4.99.0", None, false),
        (
            "Python 5",
            "  LANGFUSE-PYTHON ",
            "langfuse-sdk",
            "5.0.0",
            None,
            true,
        ),
        (
            "Python PEP 440 release candidate",
            "python",
            "langfuse-sdk",
            "5.0.0rc1",
            None,
            true,
        ),
        (
            "JavaScript 5",
            "@langfuse/otel",
            "langfuse-sdk",
            "5.99.1",
            None,
            false,
        ),
        (
            "JavaScript 6",
            "typescript",
            "langfuse-sdk-v2",
            "6.0.0",
            None,
            true,
        ),
        (
            "uppercase v version is rejected",
            "python",
            "langfuse-sdk",
            "V5.0.0",
            None,
            false,
        ),
        (
            "header wins over resource language",
            "python",
            "langfuse-sdk",
            "5.0.0",
            Some("nodejs"),
            true,
        ),
        (
            "language fallback",
            "unknown",
            "langfuse-sdk",
            "6.0.0-beta.1",
            Some("nodejs"),
            true,
        ),
        (
            "non-Langfuse scope",
            "python",
            "openinference",
            "5.0.0",
            None,
            false,
        ),
    ];

    for (name, sdk_name, scope_name, scope_version, language, should_decode) in cases {
        let event = metadata_event(
            vec![string_attribute(
                "langfuse.observation.metadata.environment",
                "\"prod\"",
            )],
            sdk_name,
            scope_name,
            scope_version,
            language,
        );
        let expected = if should_decode {
            json!("prod")
        } else {
            json!("\"prod\"")
        };
        assert_eq!(event.metadata["environment"], expected, "{name}");
    }
}

/// Check that one attribute per metadata key decodes to the same metadata as a single
/// attribute holding the whole object.
fn check_per_key_metadata_matches_blob(metadata: &Value) -> Result<(), TestCaseError> {
    for domain in ["observation", "trace"] {
        let blob = metadata_event(
            vec![string_attribute(
                &format!("langfuse.{domain}.metadata"),
                &metadata.to_string(),
            )],
            "python",
            "langfuse-sdk",
            "5.0.0",
            None,
        );
        let per_key = metadata
            .as_object()
            .unwrap()
            .iter()
            .map(|(key, value)| {
                string_attribute(
                    &format!("langfuse.{domain}.metadata.{}", key.as_str()),
                    &serde_json::to_string(value).unwrap(),
                )
            })
            .collect();
        let decoded = metadata_event(per_key, "python", "langfuse-sdk", "5.0.0", None);

        prop_assert_eq!(&decoded.metadata, &blob.metadata, "{}", domain);
        prop_assert_eq!(
            crate::otel::types::flatten_object_owned(decoded.metadata.clone()),
            crate::otel::types::flatten_object_owned(blob.metadata.clone()),
            "{} flattened metadata",
            domain
        );
    }
    Ok(())
}

#[test]
fn per_key_metadata_scalars_objects_and_arrays_match_a_blob() {
    check_per_key_metadata_matches_blob(&json!({
        "environment": "prod",
        "count": 42,
        "ratio": 1.5,
        "large": 9007199254740993u64,
        "enabled": true,
        "missing": null,
        "database": {"host": "localhost", "port": 5432},
        "steps": [{"name": "fetch", "args": {"url": "https://example.com"}}],
    }))
    .unwrap();

    // A per-key attribute needs a name, and `__proto__` is reserved in that position.
    let key = prop::collection::vec(any::<char>(), 1..=8)
        .prop_map(String::from_iter)
        .prop_filter("reserved metadata key", |key| key != "__proto__");
    proptest!(|(entries in prop::collection::vec((key, ordinary_json()), 1..=4))| {
        let metadata = Value::from(serde_json::Value::Object(entries.into_iter().collect()));
        check_per_key_metadata_matches_blob(&metadata)?;
    });
}

#[test]
fn preserves_truncated_per_key_values_while_decoding_valid_siblings() {
    let event = metadata_event(
        vec![
            string_attribute(
                "langfuse.observation.metadata.note",
                r#"{"message":"truncated"#,
            ),
            string_attribute("langfuse.observation.metadata.environment", "\"prod\""),
        ],
        "python",
        "langfuse-sdk",
        "5.0.0",
        None,
    );

    assert_eq!(event.metadata["note"], json!(r#"{"message":"truncated"#));
    assert_eq!(event.metadata["environment"], json!("prod"));
}
