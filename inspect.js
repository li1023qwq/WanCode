await page.goto("https://github.com/li1023qwq/WanCode", {waitUntil: "domcontentloaded"});
return await tabbit.observe({frames: "none", maxChars: 8000});