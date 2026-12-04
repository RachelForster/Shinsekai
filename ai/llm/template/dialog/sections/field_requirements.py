"""Only plugin-specific field changes need additional requirement text."""

from sdk.types import OutputFieldSpec
from ...core import TextSection
from ..context import DialogTemplateContext
from ..patches import apply_field_patches


def _base_fields(context: DialogTemplateContext) -> dict[str, OutputFieldSpec]:
    definitions = (
        (
            "character_name",
            "r_cname",
            True,
            True,
            {
                "names": context.names,
                "cot_part": "",
                "fixed_roles": "",
                "opt_scene": "",
                "opt_bgm": "",
                "opt_cg": "",
            },
        ),
        (
            "sprite", "r_full_sprite" if context.uses_full_sprite_ids else "r_sprite",
            True, not context.uses_vibe, {},
        ),
        ("vibe", "r_vibe", True, context.uses_vibe, {}),
        (
            "speech",
            "r_speech",
            True,
            True,
            {"speech_lang_name": context.translate("speech_lang_name")},
        ),
        ("effect", "r_effect", False, context.use_effect, {}),
        (
            "translate",
            "r_translate_mandatory" if context.translation_mandatory else "r_translate",
            bool(context.translation_mandatory),
            context.use_llm_translation,
            {"target_voice_name": context.target_voice_name},
        ),
    )
    fields = {
        key: OutputFieldSpec(
            key,
            description=context.translate(rule, **arguments),
            required=required,
        )
        for key, rule, required, enabled, arguments in definitions
        if enabled
    }
    return fields


def _protected_fields(context: DialogTemplateContext) -> frozenset[str]:
    selection_field = "vibe" if context.uses_vibe else "sprite"
    protected = {"character_name", "speech", selection_field}
    if context.translation_mandatory and context.use_llm_translation:
        protected.add("translate")
    return frozenset(protected)


def _mandatory_fields(context: DialogTemplateContext) -> frozenset[str]:
    if context.translation_mandatory and context.use_llm_translation:
        return frozenset({"translate"})
    return frozenset()


def _patched_fields(
    context: DialogTemplateContext,
    fields: dict[str, OutputFieldSpec],
) -> dict[str, OutputFieldSpec]:
    return apply_field_patches(
        fields,
        context.output_contract_patches,
        protected_fields=_protected_fields(context),
        mandatory_fields=_mandatory_fields(context),
    )


def removed_optional_fields(context: DialogTemplateContext) -> tuple[str, ...]:
    """Resolve removable builtin fields without translating their rule text."""
    if not any(patch.remove_fields for patch in context.output_contract_patches):
        return ()
    base = {
        key: OutputFieldSpec(key)
        for key, enabled in (
            ("effect", context.use_effect),
            ("translate", context.use_llm_translation),
        )
        if enabled
    }
    fields = _patched_fields(context, base)
    return tuple(key for key in base if key not in fields)


def _render_modified_field(
    output_field: OutputFieldSpec,
    *,
    locale: str,
) -> str:
    from ...core import PROMPT_CATALOG

    aliases_suffix = (
        PROMPT_CATALOG.translate(
            "dialog.field_aliases",
            locale=locale,
            aliases=", ".join(output_field.aliases),
        )
        if output_field.aliases
        else ""
    )
    spec_key = (
        "dialog.field_spec_required"
        if output_field.required
        else "dialog.field_spec_optional"
    )
    return PROMPT_CATALOG.translate(
        spec_key,
        locale=locale,
        name=output_field.key,
        field_type=output_field.type,
        description=output_field.description,
        aliases_suffix=aliases_suffix,
    )


def build_field_requirements(
    context: DialogTemplateContext,
) -> TextSection[DialogTemplateContext]:
    from ...core import PROMPT_CATALOG

    if not any(
        patch.field_patches or patch.add_fields or patch.remove_fields
        for patch in context.output_contract_patches
    ):
        return TextSection("fields", enabled=False)
    base = _base_fields(context)
    fields = _patched_fields(context, base)
    lines = tuple(
        TextSection(
            output_field.key,
            text=_render_modified_field(output_field, locale=context.locale),
        )
        for output_field in fields.values()
        if output_field != base.get(output_field.key)
    )
    lines += tuple(
        TextSection(
            key,
            text=PROMPT_CATALOG.translate(
                "dialog.field_omitted",
                locale=context.locale,
                name=key,
            ),
        )
        for key in base
        if key not in fields
    )
    return TextSection(
        "fields",
        priority=180,
        enabled=bool(lines),
        children=lines,
    )
