// How a double asks the run's stub server, which holds what the cloud
// service it stands in for would hold.
export default async (route, body) => {
  const response = await fetch(`${process.env.BLOSSM_TEST_STUB}${route}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  const answer = await response.json();
  if (!response.ok)
    throw new Error(
      `The test stub refused ${route}: ${answer.message ?? response.status}`,
    );
  return answer;
};
