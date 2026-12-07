// The name of a procedure's subscription to one action's topic.
export default ({ name, context, procedure, operationHash, topic }) =>
  `${name}${context ? `-${context}` : ""}-${procedure}-${operationHash}-${topic}`;
