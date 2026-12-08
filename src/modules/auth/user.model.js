import mongoose from "mongoose";
import bcrypt from "bcryptjs";

const userSchema = new mongoose.Schema(
    {
        name:{
            type:String,
            required: true,
            trim : true
        },
        email:{
            type:String,
            required: true,
            unique:true,
            lowercase: true,
            trim:true
        },
        password:{
            type: String,
            required: true,
            minlength: 6,
            select: false
        },
        phone:{
            type:String,
            required: true,
            unique: true
        },
        role:{
            type:String,
            enum:["rider","driver"],
            required: true
        }
    },
    {
        timestamps: true
    }
);

userSchema.pre("save", async function(){
    if(!this.isModified("password")){
        return;
    }

    this.password = await bcrypt.hash(this.password,12);
});

userSchema.methods.comparePassword = async function(enteredPassword){
    return await bcrypt.compare(enteredPassword,this.password);
};

const User = mongoose.model("User", userSchema);

export default User;