import { test, expect } from "@playwright/test";
import fs from "fs";

const wallets = {
  client: "GCLIENTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  freelancer: "GFREELANCERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  arbiter: "GARBITERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
};

async function seedWallet(page, address, role="client") {
  await page.addInitScript(({address, role}) => {
    sessionStorage.setItem("walletAddress", address);
    sessionStorage.setItem("walletType", "freighter");
    sessionStorage.setItem("userRole", role);
    localStorage.setItem("fc_role", role);
  }, {address, role});
}

async function stubExternal(page) {
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.includes("firestore.googleapis.com") || url.includes("googleapis.com") || url.includes("firebaseinstallations") || url.includes("identitytoolkit") || url.includes("horizon.stellar.org") || url.includes("soroban")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    }
    return route.continue();
  });
}

test.beforeEach(async ({ page }) => {
  await stubExternal(page);
});

test("login page renders and screenshots", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator("body")).toBeVisible();
  await page.screenshot({ path: "screenshots/phase5/login-desktop.png", fullPage: true });
});

test("responsive login/mobile screenshots", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await stubExternal(page);
  await page.goto("/login");
  await page.screenshot({ path: "screenshots/phase5/mobile-login.png", fullPage: true });
  await context.close();
});

test("seeded client can open dashboard/categories/escrow/my-jobs/resolution center", async ({ page }) => {
  await seedWallet(page, wallets.client, "client");
  await page.goto("/");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "screenshots/phase5/client-dashboard.png", fullPage: true });

  await page.goto("/categories");
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "screenshots/phase5/marketplace.png", fullPage: true });

  await page.goto("/post-job");
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "screenshots/phase5/post-job.png", fullPage: true });

  await page.goto("/my-jobs");
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "screenshots/phase5/my-jobs.png", fullPage: true });

  await page.goto("/escrow");
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "screenshots/phase5/escrow.png", fullPage: true });

  await page.goto("/resolution-center");
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "screenshots/phase5/resolution-center.png", fullPage: true });
});

test("seeded freelancer can open my-gigs and find-jobs", async ({ page }) => {
  await seedWallet(page, wallets.freelancer, "freelancer");
  await page.goto("/my-gigs");
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "screenshots/phase5/my-gigs.png", fullPage: true });
  await page.goto("/find-jobs");
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "screenshots/phase5/find-jobs.png", fullPage: true });
});

test("mobile marketplace and dispute center screenshots", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await stubExternal(page);
  await seedWallet(page, wallets.client, "client");
  await page.goto("/categories");
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "screenshots/phase5/mobile-marketplace.png", fullPage: true });
  await page.goto("/resolution-center");
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "screenshots/phase5/mobile-dispute-center.png", fullPage: true });
  await context.close();
});
