import type { ToolCall, ToolDefinition, ToolResult } from "./schemas.js";

/**
 * Allowlisted tool definitions with validation before execution.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  register(definition: ToolDefinition): void {
    if (!definition.name || this.tools.has(definition.name)) {
      throw new Error(`Invalid or duplicate tool name: ${JSON.stringify(definition.name)}`);
    }
    this.tools.set(definition.name, definition);
  }

  schemas(): Array<{
    type: "function";
    function: {
      name: string;
      description: string;
      parameters: Record<string, unknown>;
    };
  }> {
    return Array.from(this.tools.values()).map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
  }

  execute(call: ToolCall): ToolResult {
    const tool = this.tools.get(call.name);
    if (!tool) {
      return {
        status: "rejected",
        message: `Tool ${JSON.stringify(call.name)} is not available.`,
        data: {},
      };
    }
    if (
      typeof call.arguments !== "object" ||
      call.arguments === null ||
      Array.isArray(call.arguments)
    ) {
      return {
        status: "rejected",
        message: "Tool arguments must be an object.",
        data: {},
      };
    }

    let validated: Record<string, unknown>;
    try {
      validated = tool.validate(call.arguments);
    } catch (error) {
      return {
        status: "rejected",
        message: error instanceof Error ? error.message : String(error),
        data: {},
      };
    }

    if (tool.requiresConfirmation && !call.confirmedByUser) {
      return {
        status: "confirmation_required",
        message: "Explicit user confirmation is required before this operation.",
        data: {},
      };
    }

    return tool.handler(validated);
  }
}
