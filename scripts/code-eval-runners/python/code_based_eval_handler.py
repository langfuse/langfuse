import asyncio
import dataclasses
import json
import traceback
from dataclasses import dataclass, field
from typing import Any

from langfuse_errors import LangfuseConfigurationError


@dataclass
class ToolCall:
    id: str = ""
    name: str = ""
    arguments: Any = None
    type: str = ""
    index: int = 0

    @classmethod
    def from_payload(cls, raw: Any):
        entry = raw if isinstance(raw, dict) else {}
        return cls(
            id=entry.get("id") or "",
            name=entry.get("name") or "",
            arguments=entry.get("arguments"),
            type=entry.get("type") or "",
            index=entry.get("index") or 0,
        )


@dataclass
class ObservationContext:
    input: Any = None
    output: Any = None
    metadata: Any = None
    tool_calls: list[ToolCall] = field(default_factory=list)


@dataclass
class ExperimentContext:
    item_expected_output: Any = None
    item_metadata: Any = None


@dataclass
class TraceContext:
    threads: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class SessionContext:
    threads: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class EvaluationContext:
    observation: ObservationContext | None = None
    experiment: ExperimentContext | None = None
    trace: TraceContext | None = None
    target_type: str = "observation"
    session: SessionContext | None = None

    @classmethod
    def from_payload(cls, payload: dict[str, Any]):
        # Only the target's own context is set, so code written for another
        # scope fails on None instead of scoring empty data.
        target_type = payload.get("targetType")
        if target_type == "trace":
            trace = payload.get("trace") or {}
            return cls(
                target_type="trace",
                trace=TraceContext(threads=trace.get("threads") or []),
            )
        if target_type == "session":
            session = payload.get("session") or {}
            return cls(
                target_type="session",
                session=SessionContext(threads=session.get("threads") or []),
            )
        observation = payload.get("observation") or {}
        experiment = payload.get("experiment")
        return cls(
            observation=ObservationContext(
                input=observation.get("input"),
                output=observation.get("output"),
                metadata=observation.get("metadata"),
                tool_calls=[
                    ToolCall.from_payload(call)
                    for call in observation.get("toolCalls") or []
                ],
            ),
            experiment=ExperimentContext(
                item_expected_output=experiment.get("itemExpectedOutput"),
                item_metadata=experiment.get("itemMetadata"),
            )
            if isinstance(experiment, dict)
            else None,
        )


# Public dataclasses exposed to user evaluator code. Field names are Pythonic
# (snake_case); they are translated to the camelCase wire format (`dataType`,
# `configId`) by `to_jsonable` so users can return an `EvaluationResult`
# directly without manual key mangling.
@dataclass
class Score:
    value: int | float | str | bool
    name: str
    data_type: str | None = None
    comment: str | None = None
    config_id: str | None = None
    metadata: dict[str, Any] | None = None


@dataclass
class EvaluationResult:
    scores: list[Score] = field(default_factory=list)


# Mapping from dataclass snake_case field names to the camelCase keys expected
# by the dispatcher wire schema. Kept as an explicit allowlist so that user
# metadata payloads (which may legitimately contain snake_case keys) are never
# rewritten — only dataclass field names are translated.
_DATACLASS_FIELD_NAME_OVERRIDES: dict[str, str] = {
    "data_type": "dataType",
    "config_id": "configId",
}


def handler(event, context):
    namespace = {
        "EvaluationContext": EvaluationContext,
        "ObservationContext": ObservationContext,
        "ExperimentContext": ExperimentContext,
        "TraceContext": TraceContext,
        "SessionContext": SessionContext,
        "EvaluationResult": EvaluationResult,
        "Score": Score,
        "ToolCall": ToolCall,
    }

    try:
        exec(event["code"]["source"], namespace)
    except Exception as error:
        return runner_error(
            "INVALID_SOURCE", f"Failed to load evaluator source: {format_error(error)}"
        )

    evaluate = namespace.get("evaluate")
    if not callable(evaluate):
        return runner_error(
            "INVALID_SOURCE",
            format_error(LangfuseConfigurationError("Evaluator source must define an evaluate(ctx) function")),
        )

    try:
        result = evaluate(EvaluationContext.from_payload(event.get("payload", {})))
        if asyncio.iscoroutine(result):
            result = asyncio.run(result)
    except Exception as error:
        return runner_error("USER_CODE_ERROR", format_error(error))

    # Cycles raise RecursionError, or ValueError from json.dumps.
    try:
        return normalize_result(result)
    except (RecursionError, ValueError) as error:
        return runner_error(
            "INVALID_RESULT",
            "Evaluator returned a result that could not be serialized: "
            f"{format_error(error)}",
        )


def normalize_result(result):
    normalized = to_jsonable(result)

    if not isinstance(normalized, dict) or not isinstance(
        normalized.get("scores"), list
    ):
        return runner_error(
            "INVALID_RESULT",
            "Evaluator must return an object shaped like { scores: [...] }",
        )

    for score in normalized["scores"]:
        if not isinstance(score, dict):
            continue

        # Plain dictionaries bypass the Score dataclass field translation.
        # Retry known Python aliases at the score boundary without rewriting
        # arbitrary user metadata. Explicit wire-format keys take precedence.
        for alias, key in _DATACLASS_FIELD_NAME_OVERRIDES.items():
            if alias not in score:
                continue

            alias_value = score.pop(alias)
            if alias_value is not None and key not in score:
                score[key] = alias_value

    return normalized


def to_jsonable(value):
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        # Translate snake_case dataclass field names to the camelCase wire
        # format and drop None-valued optional fields so that the result
        # matches the union variants in the TypeScript schema (e.g. the
        # `dataType: undefined` variant).
        result = {}
        for f in dataclasses.fields(value):
            raw = getattr(value, f.name)
            if raw is None:
                continue
            key = _DATACLASS_FIELD_NAME_OVERRIDES.get(f.name, f.name)
            result[key] = to_jsonable(raw)
        return result

    if isinstance(value, list):
        return [to_jsonable(item) for item in value]

    if isinstance(value, dict):
        return {key: to_jsonable(item) for key, item in value.items()}

    try:
        json.dumps(value)
        return value
    except TypeError:
        return str(value)


def format_error(error: BaseException) -> str:
    # Bare str() is cryptic for common exceptions — str(KeyError("text")) is
    # just "'text'" — so always lead with the exception type, Python style.
    name = type(error).__name__
    message = str(error)
    formatted = f"{name}: {message}" if message else name

    line = _user_code_line(error)
    if line is not None:
        formatted = f"{formatted} (line {line})"

    return formatted


def _user_code_line(error: BaseException) -> int | None:
    # exec() compiles the evaluator source with filename "<string>", so the
    # innermost such frame is where the user's own code raised.
    for frame in reversed(traceback.extract_tb(error.__traceback__)):
        if frame.filename == "<string>":
            return frame.lineno
    return None


def runner_error(code: str, message: str):
    return {"error": {"code": code, "message": message}}
