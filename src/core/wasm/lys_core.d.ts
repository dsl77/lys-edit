/* tslint:disable */
/* eslint-disable */

export class DevelopedImage {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Pixels RGBA em half float (bits), prontos para `texImage2D(..., HALF_FLOAT, ...)`.
     */
    take_data(): Uint16Array;
    readonly height: number;
    readonly width: number;
}

/**
 * Nome, câmera e conteúdo de um perfil DCP (JSON).
 */
export function dcp_info(dcp: Uint8Array | number[]): string;

export function raw_develop(bytes: Uint8Array | number[], max_side: number): DevelopedImage;

/**
 * Revela com um perfil de câmera DCP.
 */
export function raw_develop_dcp(bytes: Uint8Array | number[], max_side: number, dcp: Uint8Array | number[]): DevelopedImage;

export function raw_info(bytes: Uint8Array | number[]): string;

export function raw_preview_jpeg(bytes: Uint8Array | number[], max_side: number): Uint8Array;

export function start(): void;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_developedimage_free: (a: number, b: number) => void;
    readonly dcp_info: (a: number, b: number) => [number, number, number, number];
    readonly developedimage_height: (a: number) => number;
    readonly developedimage_take_data: (a: number) => any;
    readonly developedimage_width: (a: number) => number;
    readonly raw_develop: (a: number, b: number, c: number) => [number, number, number];
    readonly raw_develop_dcp: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly raw_info: (a: number, b: number) => [number, number, number, number];
    readonly raw_preview_jpeg: (a: number, b: number, c: number) => [number, number, number, number];
    readonly start: () => void;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
