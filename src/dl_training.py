"""Training primitives shared by the isolated worker and the reference checks."""

OPTIMIZERS = ("adamw", "adam", "sgd", "rmsprop", "adagrad", "adamax", "radam", "nadam", "adadelta", "asgd", "rprop")
REGRESSION = ("mse", "mae", "huber", "smooth_l1")


def check_training_options(plan):
    if plan.get("optimizer", "adamw") not in OPTIMIZERS:
        raise ValueError("不支持的优化器")
    steps=plan.get("accumulate",1)
    if type(steps) is not int or not 1<=steps<=16:
        raise ValueError("梯度累积次数应为 1–16 的整数")
    loss = plan.get("dataLoss", "mse")
    if loss not in REGRESSION:
        raise ValueError("不支持的监督损失")
    if loss != "mse" and (plan.get("pinn") or plan.get("heteroscedastic")):
        raise ValueError("无标签或异方差模式使用专用目标，请将监督损失恢复为默认值")
    scale = plan.get("lossScale", 1)
    if type(scale) not in (int, float) or not 0.001 <= scale <= 100:
        raise ValueError("损失阈值应在 0.001 至 100 之间")


def make_optimizer(torch, parameters, name, lr):
    optim = torch.optim
    classes = {"adamw": optim.AdamW, "adam": optim.Adam, "sgd": optim.SGD,
               "rmsprop": optim.RMSprop, "adagrad": optim.Adagrad,
               "adamax": optim.Adamax, "radam": optim.RAdam, "nadam": optim.NAdam,
               "adadelta": optim.Adadelta, "asgd": optim.ASGD, "rprop": optim.Rprop}
    return classes[name](parameters, lr=lr, **({"momentum": 0.9} if name == "sgd" else {}))


def pointwise_loss(torch, prediction, target, plan):
    kind = plan.get("dataLoss", "mse")
    scale = plan.get("lossScale", 1.0)
    if kind == "mse":
        return (prediction - target).square()
    if kind == "mae":
        return (prediction - target).abs()
    if kind == "huber":
        return torch.nn.functional.huber_loss(prediction, target, reduction="none", delta=scale)
    if kind == "smooth_l1":
        return torch.nn.functional.smooth_l1_loss(prediction, target, reduction="none", beta=scale)
    raise ValueError("不支持的监督损失")
