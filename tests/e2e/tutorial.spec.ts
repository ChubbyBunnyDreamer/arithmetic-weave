import { expect, test } from '@playwright/test';

async function showTutorial(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    localStorage.removeItem('arithmetic-weave:guided-tutorial:v1');
  });
}

test('guided tutorial highlights each control and is skippable at every step', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The mobile project has its own step sequence.');
  await showTutorial(page);
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  const tutorial = page.locator('.guided-tutorial');
  await expect(tutorial).toHaveCount(1);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(tutorial.locator('.guided-tutorial-spotlight')).toHaveCount(1);

  for (let step = 1; step <= 15; step++) {
    await expect(tutorial.getByText(`Step ${step} of 15`)).toBeVisible();
    await expect(tutorial.locator('.guided-tutorial-spotlight')).toHaveCount(1);
    await tutorial.getByRole('button', { name: 'Skip step', exact: true }).click();
  }

  await expect(tutorial).toHaveCount(0);
  await expect(page.locator('.artwork path').first()).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('arithmetic-weave:guided-tutorial:v1'))).toBe('finished');
});

test('guided tutorial follows real clicks through the static mesh workflow', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The mobile project has its own guided sequence.');
  await showTutorial(page);
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  const tutorial = page.locator('.guided-tutorial');
  await expect(tutorial.getByText('Step 1 of 15')).toBeVisible();

  await page.locator('[data-tutorial-target="canvas"]').click();
  await expect(tutorial.getByText('Step 2 of 15')).toBeVisible();
  await page.locator('[data-tutorial-target="preset"]').click();
  await expect(tutorial.getByText('Step 3 of 15')).toBeVisible();
  await expect(page.getByLabel('Project name')).toHaveValue('Verdant resonance');

  await page.locator('[data-tutorial-target="design"]').click();
  await expect(tutorial.getByText('Step 4 of 15')).toBeVisible();
  await page.locator('[data-tutorial-target="layer"]').click();
  await expect(tutorial.getByText('Step 5 of 15')).toBeVisible();
  await page.locator('[data-tutorial-target="relation"]').click();
  await expect(tutorial.getByText('Step 6 of 15')).toBeVisible();

  // The add-relation step introduces the control without opening its modal,
  // because a native dialog would cover the tutorial card.
  await page.locator('[data-tutorial-target="add-relation"]').click();
  await expect(tutorial.getByText('Step 7 of 15')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'What comes next?' })).toHaveCount(0);

  await page.locator('[data-tutorial-target="interaction"]').click();
  await expect(tutorial.getByText('Step 8 of 15')).toBeVisible();
  await page.locator('[data-tutorial-target="mesh-network"]').click();
  await page.locator('.artwork-gpu').waitFor({ state: 'visible' });
  await expect(page.locator('.mesh-node')).toHaveCount(0);
  await expect(page.locator('.mesh-network')).toHaveCount(0);
  await expect(tutorial.getByText('Step 9 of 15')).toBeVisible();

  await page.locator('[data-tutorial-target="mesh-influence"]').click();
  await expect(tutorial.getByText('Step 10 of 15')).toBeVisible();
  await page.locator('[data-tutorial-target="reset-mesh"]').click();
  await expect(tutorial.getByText('Step 11 of 15')).toBeVisible();

  await page.locator('[data-tutorial-target="new-composition"]').click();
  await expect(tutorial.getByText('Step 12 of 15')).toBeVisible();

  // Preset saving is likewise introduced without opening its name dialog.
  await page.locator('[data-tutorial-target="save-preset"]').click();
  await expect(tutorial.getByText('Step 13 of 15')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Keep this recipe.' })).toHaveCount(0);
  await page.locator('[data-tutorial-target="save-project"]').click();
  await expect(tutorial.getByText('Step 14 of 15')).toBeVisible();

  // The export step introduces the control but does not open the modal, so
  // the browser top layer cannot cover the final tutorial card.
  await page.locator('[data-tutorial-target="export"]').click();
  await expect(tutorial.getByText('Step 15 of 15')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Take your weave with you.' })).toHaveCount(0);
  await page.locator('[data-tutorial-target="restart-tutorial"]').click();
  await expect(tutorial).toHaveCount(0);
});

test('guided tutorial can be dismissed immediately and restarted from the header', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The mobile controls are covered by the mobile guided sequence.');
  await showTutorial(page);
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await page.locator('.guided-tutorial').getByRole('button', { name: 'Skip tutorial', exact: true }).click();
  await expect(page.locator('.guided-tutorial')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('arithmetic-weave:guided-tutorial:v1'))).toBe('finished');

  await page.getByRole('button', { name: 'Open guided tutorial' }).click();
  await expect(page.locator('.guided-tutorial').getByText('Step 1 of 15')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.guided-tutorial')).toHaveCount(0);
});

test('mobile guided tutorial opens and closes the control panel', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The step sequence is specific to the mobile layout.');
  await showTutorial(page);
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await expect(page.locator('.guided-tutorial').getByText('Step 1 of 17')).toBeVisible();
  await expect(page.locator('.guided-tutorial-spotlight')).toBeVisible();
  await page.locator('[data-tutorial-target="canvas"]').click();
  await expect(page.locator('.guided-tutorial').getByText('Step 2 of 17')).toBeVisible();
  await expect(page.locator('.guided-tutorial-spotlight')).toBeVisible();
  await page.locator('[data-tutorial-target="open-controls"]').click();

  // Walk to the close-control step with skip, then use the real close button.
  for (let step = 3; step < 13; step++) {
    await page.locator('.guided-tutorial').getByRole('button', { name: 'Skip step', exact: true }).click();
  }
  await expect(page.locator('.guided-tutorial').getByText('Step 13 of 17')).toBeVisible();
  await expect(page.locator('.guided-tutorial-spotlight')).toBeVisible();
  await page.locator('[data-tutorial-target="close-controls"]').click();
  await expect(page.locator('.guided-tutorial').getByText('Step 14 of 17')).toBeVisible();
  await expect(page.locator('.inspector')).not.toHaveClass(/mobile-open/);
  await page.locator('.guided-tutorial').getByRole('button', { name: 'Skip tutorial', exact: true }).click();
  await expect(page.locator('.guided-tutorial')).toHaveCount(0);
});
