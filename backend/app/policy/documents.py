from dataclasses import dataclass
from datetime import date
from hashlib import sha256
import json
from pathlib import Path
import re


class PolicyValidationError(ValueError):
    pass


@dataclass(frozen=True)
class PolicyMetadata:
    policy_identifier: str
    title: str
    version: str
    effective_date: date
    category: str
    active: bool


@dataclass(frozen=True)
class PolicySection:
    identifier: str
    title: str
    text: str


@dataclass(frozen=True)
class ParsedPolicy:
    metadata: PolicyMetadata
    source: str
    content: str
    content_hash: str
    sections: tuple[PolicySection, ...]


@dataclass(frozen=True)
class PolicyChunkData:
    identifier: str
    ordinal: int
    section_identifier: str
    section_title: str
    text: str


_HEADER = re.compile(r"(?m)^(#{1,6})\s+(.+?)\s*$")
_REQUIRED = {"policy_id", "title", "version", "effective_date", "category", "active"}


def parse_policy(path: Path) -> ParsedPolicy:
    if path.suffix.lower() not in {".md", ".txt"}:
        raise PolicyValidationError("Only Markdown and plain-text policy files are supported.")
    raw = path.read_text(encoding="utf-8-sig")
    if raw.startswith("---\n") or raw.startswith("---\r\n"):
        lines = raw.splitlines()
        try:
            end = lines.index("---", 1)
        except ValueError as exc:
            raise PolicyValidationError(f"{path.name}: metadata block is not closed.") from exc
        metadata_lines, body = lines[1:end], "\n".join(lines[end + 1:])
        values = {}
        for line in metadata_lines:
            if ":" not in line:
                raise PolicyValidationError(f"{path.name}: invalid metadata line.")
            key, value = line.split(":", 1)
            values[key.strip()] = value.strip().strip('"\'')
        missing = _REQUIRED - values.keys()
        if missing:
            raise PolicyValidationError(f"{path.name}: missing metadata {', '.join(sorted(missing))}.")
        active_value = values["active"].lower()
        if active_value not in {"true", "false"}:
            raise PolicyValidationError(f"{path.name}: active must be true or false.")
        try:
            effective = date.fromisoformat(values["effective_date"])
        except ValueError as exc:
            raise PolicyValidationError(f"{path.name}: effective_date must use YYYY-MM-DD.") from exc
        metadata = PolicyMetadata(values["policy_id"], values["title"], values["version"], effective,
                                  values["category"].lower(), active_value == "true")
    elif path.suffix.lower() == ".txt":
        raise PolicyValidationError(f"{path.name}: plain-text policies require the same metadata header.")
    else:
        raise PolicyValidationError(f"{path.name}: Markdown policies require a metadata header.")
    body = normalize_content(body)
    if not body:
        raise PolicyValidationError(f"{path.name}: policy content is empty.")
    sections = split_sections(body)
    hash_material = json.dumps({
        "policy_id": metadata.policy_identifier, "title": metadata.title, "version": metadata.version,
        "effective_date": effective.isoformat(), "category": metadata.category,
        "content": body,
    }, sort_keys=True)
    return ParsedPolicy(metadata, path.name, body, sha256(hash_material.encode()).hexdigest(), sections)


def normalize_content(content: str) -> str:
    content = content.replace("\r\n", "\n").replace("\r", "\n")
    lines = [line.rstrip() for line in content.split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def split_sections(content: str) -> tuple[PolicySection, ...]:
    matches = list(_HEADER.finditer(content))
    if not matches:
        return (PolicySection("body", "Policy", content),)
    result = []
    if content[:matches[0].start()].strip():
        result.append(PolicySection("preamble", "Policy", content[:matches[0].start()].strip()))
    for index, match in enumerate(matches):
        start = match.start()
        end = matches[index + 1].start() if index + 1 < len(matches) else len(content)
        title = match.group(2).strip()
        identifier = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-") or f"section-{index + 1}"
        result.append(PolicySection(identifier, title, content[start:end].strip()))
    return tuple(result)


def chunk_policy(policy: ParsedPolicy, chunk_size: int, overlap: int) -> tuple[PolicyChunkData, ...]:
    if overlap >= chunk_size:
        raise PolicyValidationError("Chunk overlap must be smaller than chunk size.")
    chunks = []
    for section in policy.sections:
        text = section.text
        start = 0
        while start < len(text):
            end = min(len(text), start + chunk_size)
            if end < len(text):
                boundary = text.rfind("\n", start, end)
                if boundary > start + chunk_size // 2:
                    end = boundary
            excerpt = text[start:end].strip()
            ordinal = len(chunks)
            chunk_id = sha256(
                f"{policy.metadata.policy_identifier}\0{policy.metadata.version}\0{section.identifier}\0{ordinal}\0{excerpt}".encode()
            ).hexdigest()
            chunks.append(PolicyChunkData(chunk_id, ordinal, section.identifier, section.title, excerpt))
            if end >= len(text):
                break
            start = max(start + 1, end - overlap)
    return tuple(chunks)
