import { Router } from "express";
import { discoveryController } from "../controllers/discovery.controller";

export const discoveryRouter = Router();

discoveryRouter.get("/city-hubs", (req, res, next) =>
  discoveryController.listCityHubs(req, res, next)
);

discoveryRouter.get("/city-hubs/:cityHubId/service-areas", (req, res, next) =>
  discoveryController.listCityHubAreas(req, res, next)
);

discoveryRouter.get("/service-areas", (req, res, next) =>
  discoveryController.listServiceAreas(req, res, next)
);

discoveryRouter.get("/service-categories", (req, res, next) =>
  discoveryController.listCategories(req, res, next)
);

discoveryRouter.get("/services", (req, res, next) =>
  discoveryController.listServices(req, res, next)
);

discoveryRouter.get("/services/:serviceId", (req, res, next) =>
  discoveryController.getServiceDetail(req, res, next)
);
