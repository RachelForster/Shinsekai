"""Apply SDK output-contract patches without coupling them to prompt sections."""

import logging
from collections.abc import Sequence

from sdk.types import (
    FieldPatch,
    OutputContractPatch,
    OutputFieldSpec,
    RequirementPatch,
    RequirementSpec,
)

logger = logging.getLogger(__name__)


def _apply_field_patch(field: OutputFieldSpec, patch: FieldPatch) -> OutputFieldSpec:
    desc = field.description
    if patch.description:
        desc = patch.description
    if patch.enum:
        enum_text = ", ".join(str(x) for x in patch.enum)
        desc = f"{desc} Allowed values: {enum_text}."
    return OutputFieldSpec(
        key=field.key,
        type=patch.type or field.type,
        description=desc,
        required=field.required if patch.required is None else bool(patch.required),
        aliases=field.aliases,
    )


def _apply_requirement_patch(
    requirement: RequirementSpec,
    patch: RequirementPatch,
) -> RequirementSpec:
    if patch.mode == "remove":
        return RequirementSpec(
            id=requirement.id,
            text=requirement.text,
            order=requirement.order,
            enabled=False,
        )
    if patch.mode == "replace":
        return RequirementSpec(
            id=requirement.id,
            text=patch.text,
            order=requirement.order,
            enabled=requirement.enabled,
        )
    if patch.mode == "prepend":
        return RequirementSpec(
            id=requirement.id,
            text=f"{patch.text} {requirement.text}".strip(),
            order=requirement.order,
            enabled=requirement.enabled,
        )
    if patch.mode == "append":
        return RequirementSpec(
            id=requirement.id,
            text=f"{requirement.text} {patch.text}".strip(),
            order=requirement.order,
            enabled=requirement.enabled,
        )
    logger.warning(
        "Unknown RequirementPatch.mode %r for requirement %s; leaving requirement unchanged",
        patch.mode,
        requirement.id,
    )
    return requirement


def apply_field_patches(
    fields: dict[str, OutputFieldSpec],
    contract_patches: Sequence[OutputContractPatch],
    *,
    protected_fields: frozenset[str] = frozenset(
        {"character_name", "speech", "sprite"}
    ),
    mandatory_fields: frozenset[str] = frozenset(),
) -> dict[str, OutputFieldSpec]:
    effective_protected = protected_fields | mandatory_fields
    fields = dict(fields)
    for patch in sorted(contract_patches, key=lambda p: p.priority):
        for key in patch.remove_fields:
            if key in mandatory_fields:
                logger.warning(
                    "Mandatory field %r cannot be removed by OutputContractPatch %r; ignoring",
                    key,
                    patch.id,
                )
                continue
            if key not in effective_protected:
                fields.pop(key, None)
        for key, field_patch in patch.field_patches.items():
            existing = fields.get(key)
            if existing is not None:
                updated = _apply_field_patch(existing, field_patch)
                if key in mandatory_fields and not updated.required:
                    logger.warning(
                        "Mandatory field %r cannot be downgraded to optional by OutputContractPatch %r; keeping required=True",
                        key,
                        patch.id,
                    )
                    updated = OutputFieldSpec(
                        key=updated.key,
                        type=updated.type,
                        description=updated.description,
                        required=True,
                        aliases=updated.aliases,
                    )
                fields[key] = updated
        for field in patch.add_fields:
            required = field.required
            if field.key in mandatory_fields and not required:
                logger.warning(
                    "Mandatory field %r cannot be added as optional by OutputContractPatch %r; keeping required=True",
                    field.key,
                    patch.id,
                )
                required = True
            fields[field.key] = OutputFieldSpec(
                key=field.key,
                type=field.type,
                description=field.description,
                required=required,
                aliases=field.aliases,
            )
    return fields


def apply_requirement_patches(
    requirements: Sequence[RequirementSpec],
    contract_patches: Sequence[OutputContractPatch],
    *,
    protected_requirements: frozenset[str] = frozenset(),
) -> list[RequirementSpec]:
    requirement_by_id = {item.id: item for item in requirements}
    for patch in sorted(contract_patches, key=lambda p: p.priority):
        for req_id, req_patch in patch.requirement_patches.items():
            if req_id in requirement_by_id:
                if req_id in protected_requirements and req_patch.mode not in (
                    "prepend",
                    "append",
                ):
                    logger.warning(
                        "Protected requirement %r cannot use %r from OutputContractPatch %r; skipping",
                        req_id,
                        req_patch.mode,
                        patch.id,
                    )
                    continue
                requirement_by_id[req_id] = _apply_requirement_patch(
                    requirement_by_id[req_id], req_patch
                )
        for req in patch.add_requirements:
            if req.id in protected_requirements and req.id in requirement_by_id:
                logger.warning(
                    "Protected requirement %r cannot be overridden by OutputContractPatch %r; skipping",
                    req.id,
                    patch.id,
                )
                continue
            requirement_by_id[req.id] = req
    requirements = sorted(
        (item for item in requirement_by_id.values() if item.enabled),
        key=lambda item: item.order,
    )
    return requirements
