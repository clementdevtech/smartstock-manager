if (process.env.SMARTSTOCK_UPDATE_WORKER === "1") {
  require("./updateWorker").run();
} else {
  require("./mainApp");
}
