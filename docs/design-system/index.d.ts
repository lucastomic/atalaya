import type * as React from 'react';
/** Número de orbe 1–12, asignado por orden en la lista de perfiles. */
export type OrbIndex = 1|2|3|4|5|6|7|8|9|10|11|12;
/** Los cuatro estados de una conversación o agente. Solo `needs` usa fuego. */
export type Status = 'working' | 'needs' | 'new' | 'ready';
export interface OrbProps { orb: OrbIndex; size?: 'xs'|'sm'|'md'|'lg'; status?: Status | null; label?: string }
export declare function Orb(p: OrbProps): React.ReactElement;
export interface StatusDotProps { status: Status; label?: string; hideLabel?: boolean }
export declare function StatusDot(p: StatusDotProps): React.ReactElement;
export interface KbdProps { keys: string[] }
export declare function Kbd(p: KbdProps): React.ReactElement;
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { variant?: 'primary'|'quiet'|'ghost'; size?: 'sm'|'md'; shortcut?: string[] }
export declare function Button(p: ButtonProps): React.ReactElement;
export interface AgentChipProps { name: string; orb: OrbIndex; status?: Status; active?: boolean; onClick?: () => void }
export declare function AgentChip(p: AgentChipProps): React.ReactElement;
export interface ConversationRowProps { agent: string; orb: OrbIndex; title: string; snippet: string; time: string; status: Status; selected?: boolean }
export declare function ConversationRow(p: ConversationRowProps): React.ReactElement;
export interface InboxItemProps { kind: 'approval'|'question'|'done'; agent: string; orb: OrbIndex; text: string; detail?: string; time: string; approveLabel?: string; denyLabel?: string }
export declare function InboxItem(p: InboxItemProps): React.ReactElement;
export interface PanelHeaderProps { agent: string; orb: OrbIndex; title: string; status?: Status; index?: number; active?: boolean }
export declare function PanelHeader(p: PanelHeaderProps): React.ReactElement;
export interface ToolCallProps { name: string; summary: string; output: string; open?: boolean; running?: boolean }
export declare function ToolCall(p: ToolCallProps): React.ReactElement;
export interface AgentPickerProps { query: string; agents: { name: string; role: string; orb: OrbIndex }[] }
export declare function AgentPicker(p: AgentPickerProps): React.ReactElement;
export interface GreetingProps { text?: string; summary?: React.ReactNode }
export declare function Greeting(p: GreetingProps): React.ReactElement;
declare global { interface Window { Atalaya: { Orb: typeof Orb; StatusDot: typeof StatusDot; Kbd: typeof Kbd; Button: typeof Button; AgentChip: typeof AgentChip; ConversationRow: typeof ConversationRow; InboxItem: typeof InboxItem; PanelHeader: typeof PanelHeader; ToolCall: typeof ToolCall; AgentPicker: typeof AgentPicker; Greeting: typeof Greeting } } }
