/** 并发预览只发布已有内容的栏目。用声明对象作键，保留同名栏目和源顺序。 */
export function discoveryRows<Declaration, Row>(declarations: readonly Declaration[]) {
  const ready = new Map<Declaration, Row>()
  return (declaration: Declaration, row: Row) => {
    ready.set(declaration, row)
    const ordered: Row[] = []
    for (const entry of declarations) {
      const value = ready.get(entry)
      if (value !== undefined) ordered.push(value)
    }
    return ordered
  }
}
