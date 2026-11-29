const mg = require("mongoose");

mg.set("bufferCommands", false);

const connectDB = async () => {
    if (!process.env.MONGO_URI) {
        console.log("[LostKart] MONGO_URI not set — using built-in in-memory store.");
        return;
    }
    try {
        await mg.connect(process.env.MONGO_URI, {
            serverSelectionTimeoutMS: 5000,
        });
        console.log("Mongodb Connected");
    } catch (error) {
        console.log("[LostKart] MongoDB unavailable (" + error.message + ") — using built-in in-memory store.");
    }
};
module.exports = connectDB;

// const mongoose = require("mongoose");

// const connectDB = async () => {
//     try {
//         await mongoose.connect(process.env.MONGO_URI);
//         console.log("MongoDB Connected");
//     } catch (error) {
//         console.error(error);
//         process.exit(1);
//     }
// };

// module.exports = connectDB;