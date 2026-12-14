export function validHalf(value: unknown): boolean {
  return Array.isArray(value) && value.length === 11 &&
    value.every(p => p && Number.isInteger(p.col) && p.col >= 0 && p.col < 22 &&
      Number.isInteger(p.row) && p.row >= 0 && p.row < 17) &&
    new Set(value.map(p => p.row * 22 + p.col)).size === 11;
}

export type ClubShape = Record<'home'|'away', {col:number;row:number}[]>;
export function onlineKey(uid:string){return 'club:online:v1:'+encodeURIComponent(uid)}
export function validShape(value:unknown):value is ClubShape {
  const shape=value as ClubShape | null;
  return !!shape && validHalf(shape.home) && validHalf(shape.away);
}
