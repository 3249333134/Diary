/** 本地模式的轻量哈希：仅用于乐观并发版本号与期次 id，要求「同内容同结果、改内容必变」。 */
export function stableHash(input: string): string {
  const seed = (offset: number) => {
    let hash = 0x811c9dc5 ^ offset;
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  };
  return seed(0) + seed(0x9e3779b9) + seed(0x7f4a7c15) + seed(0x85ebca6b);
}
