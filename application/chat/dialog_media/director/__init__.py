"""The stage director's registry of inputs and outputs (see ``registry``)."""

from application.chat.dialog_media.director.registry import (
    DirectorInput,
    DirectorOutput,
    LineToDirect,
    OutputAsk,
    SpriteChoices,
    director_input,
    director_inputs,
    director_output,
    director_outputs,
)

__all__ = [
    "DirectorInput",
    "DirectorOutput",
    "LineToDirect",
    "OutputAsk",
    "SpriteChoices",
    "director_input",
    "director_inputs",
    "director_output",
    "director_outputs",
]
