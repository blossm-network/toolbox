import deps from "./deps.js";

const __client = new deps.Storage();

const upload = async ({ bucket, file, destination }) => {
  const options = {
    destination: destination || file,
  };

  await __client.bucket(bucket).upload(file, options);
};

const download = async ({ bucket: bucketName, destination, file }) => {
  const bucket = __client.bucket(bucketName);

  if (file) {
    await bucket.file(file).download({
      destination,
    });
  } else {
    const [files] = await bucket.getFiles();
    const { dir, name, ext } = deps.parse(destination);
    let counter = 0;
    for (const file of files) {
      await file.download({
        destination: deps.join(
          dir,
          `${name}${counter === 0 ? "" : `_${counter}`}${ext}`
        ),
      });
      counter++;
    }
  }
};

const uploadBuffer = async ({ bucket, buffer, destination }) => {
  await __client.bucket(bucket).file(destination).save(buffer);
};

const downloadBuffer = async ({ bucket: bucketName, file }) => {
  const [contents] = await __client.bucket(bucketName).file(file).download();
  return contents;
};

const downloadContents = async ({ bucket: bucketName }) => {
  const [files] = await __client.bucket(bucketName).getFiles();
  return Promise.all(
    files.map(async (file) => {
      const [contents] = await file.download();
      return contents;
    }),
  );
};

export default {
  __client,
  upload,
  download,
  uploadBuffer,
  downloadBuffer,
  downloadContents,
};
