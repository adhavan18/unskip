export function oneAtATime() {
  let tail = Promise.resolve();
  return (operation) => {
    const current = tail.then(operation);
    tail = current.catch(() => {});
    return current;
  };
}
