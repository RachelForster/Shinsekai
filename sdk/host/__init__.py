"""Host-internal cross-layer primitives and narrow capability ports.

These modules are shared between host packages (such as ``core``, ``config``,
``application``, ``plugin_system``, and ``ai``) without introducing plugin
runtime coupling. External plugins should import from the documented public SDK
modules rather than ``sdk.host``.
"""
