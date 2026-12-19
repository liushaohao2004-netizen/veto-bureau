// Place is stable across formats: fen 0, jiao 1, yuan 2. Stagger only visible digits.
export function drumColumns(previousFen: number, amount: string) {
  const digits = amount.replace('.', '');
  const rightmost = digits === amount ? 2 : 0;
  return Array.from(digits, (ch, index) => {
    const order = digits.length - index - 1;
    const place = order + rightmost;
    const digit = Math.floor(previousFen / 10 ** place) % 10;
    return { place, order, digit, next: Number(ch) };
  });
}
