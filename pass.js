
// Get the password from the console in Node.js.
const readline = require("node:readline/promises");
const { stdin: input, stdout: output } = require("node:process");

async function main() {
    const rl = readline.createInterface({ input, output });
    const password = await rl.question("Enter the password: ");
    rl.close();

    if (password === "color of problem @3") {
        console.log("Welcome to the website");
    } else {
        console.log("Wrong password");
    }
}

main();