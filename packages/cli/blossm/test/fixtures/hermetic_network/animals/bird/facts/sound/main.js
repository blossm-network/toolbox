export default async ({ root, aggregateFn }) => {
  const { state } = await aggregateFn(root);
  return { response: { sound: state.sound } };
};
