export type CoordinateOrigin = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';

export interface CoordinateSettings {
    origin: CoordinateOrigin;
    xDirection: 1 | -1;
    yDirection: 1 | -1;
}

export function normalizeCoordinateSettings(value: unknown): CoordinateSettings {
    const settings = (value ?? {}) as Partial<CoordinateSettings>;
    const origins: CoordinateOrigin[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'];
    return {
        origin: origins.includes(settings.origin!) ? settings.origin! : 'top-left',
        xDirection: settings.xDirection === -1 ? -1 : 1,
        yDirection: settings.yDirection === -1 ? -1 : 1,
    };
}

export function transformCoordinates(
    pixel: { x: number; y: number },
    width: number,
    height: number,
    settings: CoordinateSettings,
): { x: number; y: number } {
    const origins = {
        'top-left': [0, 0],
        'top-right': [width - 1, 0],
        'bottom-left': [0, height - 1],
        'bottom-right': [width - 1, height - 1],
        center: [(width - 1) / 2, (height - 1) / 2],
    };
    const [originX, originY] = origins[settings.origin];
    return {
        x: (pixel.x - originX) * settings.xDirection,
        y: (pixel.y - originY) * settings.yDirection,
    };
}
