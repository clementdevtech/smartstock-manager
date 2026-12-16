const DATABASE_NAME = "smartstock-local-visual-collection";
const DATABASE_VERSION = 1;
const COLLECTION_STORE = "images";
const LOCAL_MODEL_URL = "indexeddb://smartstock-scanner/mobilenet-v2-050";
const DOWNLOAD_MODEL_URL =
  "https://tfhub.dev/google/imagenet/mobilenet_v2_050_224/classification/2";

let model = null;
let loadingModel = null;

export function getVisualCollectionKey(storage = globalThis.localStorage) {
  const storeId = storage?.getItem("storeId");
  if (!storeId) throw new Error("Select a store before using its local image collection.");

  let user;
  try {
    user = JSON.parse(storage.getItem("user") || "{}");
  } catch (error) {
    throw new Error("The current user information is invalid.", { cause: error });
  }
  const adminId = user?.adminId || user?.id;
  if (!adminId) throw new Error("The current administrator could not be identified.");
  return `${encodeURIComponent(String(adminId))}:${encodeURIComponent(String(storeId))}`;
}

function openCollectionDatabase() {
  if (!globalThis.indexedDB) {
    return Promise.reject(new Error("Local image storage is unavailable in this browser."));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(COLLECTION_STORE, { keyPath: "id" });
      store.createIndex("collectionKey", "collectionKey", { unique: false });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open the local image collection."));
  });
}

function transactionComplete(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("Local image storage failed."));
    transaction.onabort = () => reject(transaction.error || new Error("Local image storage was interrupted."));
  });
}

async function getCollectionItems(collectionKey) {
  const database = await openCollectionDatabase();
  try {
    const transaction = database.transaction(COLLECTION_STORE, "readonly");
    const request = transaction.objectStore(COLLECTION_STORE)
      .index("collectionKey")
      .getAll(collectionKey);
    const items = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not read the local image collection."));
    });
    return items;
  } finally {
    database.close();
  }
}

async function getTensorFlow() {
  return import("@tensorflow/tfjs");
}

export async function hasLocalVisualModel() {
  const tf = await getTensorFlow();
  const storedModels = await tf.io.listModels();
  return Boolean(storedModels[LOCAL_MODEL_URL]);
}

async function loadEmbeddingModel({ allowDownload = false, onProgress } = {}) {
  if (model) return model;
  if (loadingModel) return loadingModel;

  loadingModel = (async () => {
    const tf = await getTensorFlow();
    await tf.ready();
    const mobilenet = await import("@tensorflow-models/mobilenet");
    const storedModels = await tf.io.listModels();

    if (!storedModels[LOCAL_MODEL_URL]) {
      if (!allowDownload) {
        throw new Error("The local visual similarity model is not installed.");
      }
      const downloadedModel = await tf.loadGraphModel(DOWNLOAD_MODEL_URL, {
        fromTFHub: true,
        onProgress,
      });
      try {
        await downloadedModel.save(LOCAL_MODEL_URL);
      } finally {
        downloadedModel.dispose();
      }
    }

    model = await mobilenet.load({
      version: 2,
      alpha: 0.5,
      modelUrl: LOCAL_MODEL_URL,
      inputRange: [0, 1],
    });
    return model;
  })();

  try {
    return await loadingModel;
  } finally {
    loadingModel = null;
  }
}

async function getEmbedding(modelInstance, image) {
  const tensor = modelInstance.infer(image, true);
  try {
    return Array.from(await tensor.data());
  } finally {
    tensor.dispose();
  }
}

function createLocalThumbnail(imageDataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      try {
        const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("Local image storage is not supported.");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () => reject(new Error("The image could not be prepared for local storage."));
    image.src = imageDataUrl;
  });
}

function cosineSimilarity(left, right) {
  if (!left?.length || left.length !== right?.length) return 0;
  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftMagnitude += left[index] * left[index];
    rightMagnitude += right[index] * right[index];
  }
  if (!leftMagnitude || !rightMagnitude) return 0;
  return dot / (Math.sqrt(leftMagnitude) * Math.sqrt(rightMagnitude));
}

export function rankLocalVisualMatches(queryEmbedding, items, limit = 6) {
  if (!Array.isArray(items) || !Number.isInteger(limit) || limit < 1) return [];
  return items
    .filter((item) => Array.isArray(item?.embedding) && item.embedding.length === queryEmbedding?.length)
    .map((item) => ({
      item: {
        id: item.id,
        name: item.name,
        imageDataUrl: item.imageDataUrl,
        createdAt: item.createdAt,
      },
      similarity: cosineSimilarity(queryEmbedding, item.embedding),
    }))
    .sort((left, right) => right.similarity - left.similarity)
    .slice(0, limit);
}

export async function getLocalVisualCollectionStatus(storage = globalThis.localStorage) {
  const collectionKey = getVisualCollectionKey(storage);
  const [items, modelReady] = await Promise.all([
    getCollectionItems(collectionKey),
    hasLocalVisualModel(),
  ]);
  return {
    modelReady,
    items: items.map(({ id, name, createdAt }) => ({ id, name, createdAt })),
  };
}

export async function addImageToLocalVisualCollection({
  image,
  imageDataUrl,
  name,
}, { allowModelDownload = false, onProgress, storage = globalThis.localStorage } = {}) {
  if (!image || typeof imageDataUrl !== "string" || !imageDataUrl.startsWith("data:image/")) {
    throw new Error("A captured or uploaded image is required.");
  }
  const collectionKey = getVisualCollectionKey(storage);
  const modelInstance = await loadEmbeddingModel({ allowDownload: allowModelDownload, onProgress });
  const embedding = await getEmbedding(modelInstance, image);
  const localThumbnail = await createLocalThumbnail(imageDataUrl);
  const record = {
    id: crypto.randomUUID(),
    collectionKey,
    name: String(name || `Image ${new Date().toLocaleString()}`).slice(0, 200),
    imageDataUrl: localThumbnail,
    embedding,
    createdAt: new Date().toISOString(),
  };

  const database = await openCollectionDatabase();
  try {
    const transaction = database.transaction(COLLECTION_STORE, "readwrite");
    transaction.objectStore(COLLECTION_STORE).add(record);
    await transactionComplete(transaction);
  } finally {
    database.close();
  }

  return { id: record.id, name: record.name, createdAt: record.createdAt };
}

export async function deleteLocalVisualCollectionItem(id, storage = globalThis.localStorage) {
  if (typeof id !== "string" || !id) throw new Error("A local image ID is required.");
  const collectionKey = getVisualCollectionKey(storage);
  const database = await openCollectionDatabase();
  try {
    const transaction = database.transaction(COLLECTION_STORE, "readwrite");
    const store = transaction.objectStore(COLLECTION_STORE);
    const request = store.get(id);
    const record = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not read the local image."));
    });
    if (!record || record.collectionKey !== collectionKey) {
      transaction.abort();
      return false;
    }
    store.delete(id);
    await transactionComplete(transaction);
    return true;
  } finally {
    database.close();
  }
}

export async function searchLocalVisualMatches(image, {
  limit = 6,
  allowModelDownload = false,
  onProgress,
  storage = globalThis.localStorage,
} = {}) {
  if (!image) throw new Error("Capture or upload an image first.");
  const collectionKey = getVisualCollectionKey(storage);
  const items = await getCollectionItems(collectionKey);
  if (!items.length) return [];

  const modelInstance = await loadEmbeddingModel({ allowDownload: allowModelDownload, onProgress });
  const queryEmbedding = await getEmbedding(modelInstance, image);
  return rankLocalVisualMatches(queryEmbedding, items, limit);
}
