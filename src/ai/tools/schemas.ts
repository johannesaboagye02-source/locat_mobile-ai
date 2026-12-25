export type ToolStatus =
  | "succeeded"
  | "unavailable"
  | "rejected"
  | "confirmation_required";

export type ToolValidator = (
  argumentsObj: Record<string, unknown>,
) => Record<string, unknown>;

export type ToolHandler = (argumentsObj: Record<string, unknown>) => ToolResult;

export interface ToolCall {
  name: string;
  arguments: Record<string, unknown>;
  confirmedByUser?: boolean;
}

export interface ToolResult {
  status: ToolStatus;
  message: string;
  data: Record<string, unknown>;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  validate: ToolValidator;
  handler: ToolHandler;
  requiresConfirmation?: boolean;
}
